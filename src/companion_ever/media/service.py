"""Durable private attachments. Prepare once, then atomically bind to one message."""
import base64
import hashlib
import io
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
import time
import uuid
import wave
from datetime import datetime, timedelta, timezone

from PIL import Image, ImageOps, UnidentifiedImageError

from companion_ever.infrastructure.database.connection import transaction
from companion_ever.infrastructure.speech import SpeechRecognizer,SpeechError
from companion_ever.infrastructure.tracing import call_context
from companion_ever.prompts import load
from companion_ever.accounts.usage import LimitExceeded


def message_media(row):
    """Canonical content remains evidence; display_content retains the user's text."""
    if 'media_json' not in row.keys() or not row['media_json'] or row['media_json'] == '{}':
        return {}
    data = json.loads(row['media_json'])
    return {'display_content': data['text'], 'attachments': data['attachments']}


class MediaService:
    def __init__(self, conn, config, root, conversations, llm, *, tz_offset_hours=8):
        self.conn = conn
        self.config = config
        self.root = Path(root)
        self.conversations = conversations
        self.llm = llm
        self.speech = SpeechRecognizer(config.speech_api_key,config.speech_mode,url=config.speech_url,
                                       model=config.speech_model,resource_id=config.speech_resource_id)
        self.zone = timezone(timedelta(hours=tz_offset_hours))
        self.call_logs = None

    def usage(self, user, day=None):
        day = day or datetime.now(self.zone).date().isoformat()
        row = self.conn.execute('SELECT coalesce(sum(audio_seconds),0),coalesce(sum(image_calls),0),coalesce(sum(tts_characters),0) FROM media_usage WHERE user_id=? AND day=?', (user, day)).fetchone()
        return {'day':day, 'audio_seconds':row[0], 'image_calls':row[1],
                'audio_limit':self.config.daily_audio_seconds, 'image_limit':self.config.daily_image_calls,
                'tts_characters':row[2],'tts_limit':self.config.daily_tts_characters}

    def _reserve(self, user, row):
        used = self.usage(user)
        seconds = row['duration'] if row['kind']=='audio' else 0
        images = int(row['kind']=='image')
        if (seconds and used['audio_seconds']+seconds>used['audio_limit']) or (images and used['image_calls']+images>used['image_limit']):
            raise LimitExceeded('media_daily_limit','今日附件识别额度已用完，明天再试')
        self.conn.execute('INSERT INTO media_usage(user_id,day,audio_seconds,image_calls) VALUES (?,?,?,?)', (user,used['day'],seconds,images))

    def scope(self, user, conversation_id):
        row = self.conn.execute('SELECT * FROM conversation WHERE id=? AND user_id=?',
                                (conversation_id, user)).fetchone()
        if row is None:
            raise PermissionError('会话不存在或不可访问')
        if row['kind'] == 'private':
            self.conversations.authorizer.require_persona(user, row['persona_id'])
        elif not self.conversations.authorizer.user_repo.exists(user):
            raise PermissionError('账号已停用')
        return dict(row)

    def owned(self, user, asset_id):
        row = self.conn.execute('SELECT * FROM media_asset WHERE id=? AND user_id=?',
                                (asset_id, user)).fetchone()
        if row is None:
            raise LookupError('附件不存在')
        self.scope(user, row['conversation_id'])
        return dict(row)

    def path(self, asset_id, thumbnail=False):
        if not re.fullmatch(r'[0-9a-f]{32}', asset_id):
            raise ValueError('附件标识无效')
        return self.root / (asset_id + ('.thumb.jpg' if thumbnail else '.bin'))

    def public(self, row):
        result = {key: row[key] for key in ('id', 'kind', 'status', 'duration', 'width', 'height', 'error')}
        result.update(url=f"/api/media/{row['id']}/file", description=row['description'])
        if 'origin' in row.keys() and row['origin']=='tts':result['generated']=True
        if row['kind'] == 'image':
            result['thumbnail_url'] = f"/api/media/{row['id']}/file?thumbnail=1"
        return result

    def _normalize(self, data, kind):
        if kind == 'audio':
            if not self.config.speech_api_key:
                raise ValueError('服务器尚未配置语音识别')
            try:
                with wave.open(io.BytesIO(data)) as audio:
                    duration = audio.getnframes() / audio.getframerate()
                    if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 16000):
                        raise ValueError('请使用单声道16kHz录音')
                    if not .4 <= duration <= self.config.max_audio_seconds + .2:
                        raise ValueError('录音须在0.4至60秒之间')
                    if len(audio.readframes(audio.getnframes())) != audio.getnframes() * 2:
                        raise ValueError('录音文件不完整')
                return data, None, {'mime':'audio/wav', 'duration':duration, 'width':None, 'height':None}
            except (wave.Error, EOFError) as exc:
                raise ValueError('无法读取录音文件') from exc
        try:
            with Image.open(io.BytesIO(data)) as original:
                if original.width * original.height > 32_000_000 or original.format not in ('JPEG','PNG','WEBP','HEIF','HEIC'):
                    raise ValueError('图片尺寸或格式不支持，请重新选择')
                transposed=ImageOps.exif_transpose(original)
                if 'A' in transposed.getbands() or 'transparency' in transposed.info:
                    rgba=transposed.convert('RGBA');image=Image.new('RGB',rgba.size,'white');image.paste(rgba,mask=rgba.getchannel('A'))
                else:image=transposed.convert('RGB')
                image.thumbnail((2560, 2560))
                output = io.BytesIO()
                image.save(output, 'JPEG', quality=90)
                sizes = {'mime':'image/jpeg', 'width':image.width, 'height':image.height, 'duration':None}
                image.thumbnail((360,360))
                thumbnail = io.BytesIO()
                image.save(thumbnail, 'JPEG', quality=82)
                return output.getvalue(), thumbnail.getvalue(), sizes
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
            raise ValueError('无法读取图片，请重新选择') from exc

    def upload(self, user, cid, key, kind, data):
        if kind not in ('image','audio') or not key or len(key)>128:
            raise ValueError('附件参数无效')
        self.scope(user, cid)
        if not data or len(data)>self.config.max_upload_bytes:
            raise ValueError('单个附件须小于12MB')
        digest = hashlib.sha256(data).hexdigest()
        old = self.conn.execute('SELECT * FROM media_asset WHERE user_id=? AND conversation_id=? AND upload_key=?',
                                (user,cid,key)).fetchone()
        if old:
            if old['source_hash'] != digest or old['kind'] != kind:
                raise ValueError('同一上传标识不能用于不同文件')
            return self.public(dict(old))
        normalized, thumbnail, meta = self._normalize(data,kind)
        asset_id = uuid.uuid4().hex
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        try:
            for path, content in [(self.path(asset_id),normalized), (self.path(asset_id,True),thumbnail)]:
                if content is not None:
                    descriptor = os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
                    with os.fdopen(descriptor,'wb') as output:
                        output.write(content)
            with transaction(self.conn):
                self.scope(user,cid)
                pending = self.conn.execute('SELECT count(*) FROM media_asset WHERE user_id=? AND message_id IS NULL',(user,)).fetchone()[0]
                if pending>=20:
                    raise LimitExceeded('media_pending_limit','待发送附件过多，请先发送或移除附件')
                self.conn.execute('INSERT INTO media_asset(id,user_id,conversation_id,upload_key,source_hash,kind,mime,size,duration,width,height) '
                    'VALUES (?,?,?,?,?,?,?,?,?,?,?)', (asset_id,user,cid,key,digest,kind,meta['mime'],len(normalized),
                    meta['duration'],meta['width'],meta['height']))
        except BaseException as exc:
            self.path(asset_id).unlink(missing_ok=True)
            self.path(asset_id,True).unlink(missing_ok=True)
            if isinstance(exc,sqlite3.IntegrityError):
                old = self.conn.execute('SELECT * FROM media_asset WHERE user_id=? AND conversation_id=? AND upload_key=?',
                                        (user,cid,key)).fetchone()
                if old and old['source_hash']==digest and old['kind']==kind:
                    return self.public(dict(old))
            raise
        return self.public(self.owned(user,asset_id))

    def prepare(self, user, asset_id):
        token = uuid.uuid4().hex
        with transaction(self.conn):
            row = self.owned(user,asset_id)
            if row['status']=='ready' or row['lease_until']>time.time():
                return self.public(row)
            self._reserve(user,row)
            self.conn.execute("UPDATE media_asset SET status='processing',error=NULL,lease_token=?,lease_until=? WHERE id=?",
                              (token,time.time()+120,asset_id))
        try:
            data = self.path(asset_id).read_bytes()
            if row['kind']=='audio':
                started_at=datetime.now(timezone.utc).isoformat();clock=time.perf_counter();failed=True
                try:
                    description = self.speech.transcribe(data)
                    failed=False
                finally:
                    if self.call_logs is not None:
                        self.call_logs.append({'id':'call_'+uuid.uuid4().hex,'started_at':started_at,
                            'layer':'media','model':self.speech.model,'purpose':'speech_recognition',
                            'status':'error' if failed else 'ok','duration_ms':round((time.perf_counter()-clock)*1000,2),
                            'user_id':user,'persona_id':self.scope(user,row['conversation_id'])['persona_id'] or '',
                            'generation_id':None,'job_id':None,'attempt_id':None,'attempt':1,'call_index':1,
                            'input_tokens':None,'output_tokens':None,'cached_input_tokens':None,
                            'audio_seconds':row['duration'],
                            'speech_model':self.speech.model,'resource_id':self.speech.resource_id,
                            'error':{'kind':'speech_recognition','message':'语音识别未完成'} if failed else None})
            else:
                with call_context('media',user,self.scope(user,row['conversation_id'])['persona_id'] or '',purpose='image_description'):
                    description = self.llm.chat([
                        {'role':'system','content':load('media/image.txt')},
                        {'role':'user','content':[{'type':'image_url','image_url':{
                            'url':'data:image/jpeg;base64,'+base64.b64encode(data).decode()}}]},
                    ], timeout=60, max_retries=0, max_tokens=1024)
            description = description.strip()
            if not description or len(description)>8000:
                raise ValueError('附件识别结果为空或过长，请重试')
            if row['kind']=='image':
                description = description[:1000]
            with transaction(self.conn):
                self.owned(user,asset_id)
                self.conn.execute("UPDATE media_asset SET status='ready',description=?,lease_token=NULL,lease_until=0 WHERE id=? AND lease_token=?",
                                  (description,asset_id,token))
        except Exception as exc:
            error=str(exc) if row['kind']=='audio' and isinstance(exc,SpeechError) else '附件识别未完成，可以重试'
            logging.getLogger(__name__).warning('附件识别失败：asset=%s kind=%s',asset_id,row['kind'])
            with transaction(self.conn):
                self.conn.execute("UPDATE media_asset SET status='failed',error=?,lease_token=NULL,lease_until=0 WHERE id=? AND lease_token=?",
                                  (error,asset_id,token))
            raise ValueError(error) from None
        return self.public(self.owned(user,asset_id))

    def message_input(self, user, cid, text, asset_ids):
        if not isinstance(asset_ids,list) or any(not isinstance(i,str) for i in asset_ids) or len(asset_ids)>self.config.max_images+1 or len(set(asset_ids))!=len(asset_ids):
            raise ValueError('附件数量无效')
        try:assets = [self.owned(user,asset_id) for asset_id in asset_ids]
        except LookupError as exc:raise ValueError('附件不存在或不可访问，请重新选择') from exc
        if any(asset['conversation_id']!=cid or asset['status']!='ready' for asset in assets):
            raise ValueError('附件尚未就绪或属于其他会话')
        if sum(asset['kind']=='image' for asset in assets)>self.config.max_images or sum(asset['kind']=='audio' for asset in assets)>1:
            raise ValueError('一次最多4张图片和1段语音')
        if not assets:
            return text, None
        public = [self.public(asset) for asset in assets]
        content = text
        for index, asset in enumerate(assets,1):
            label = '图片说明，由系统识别，非用户原话' if asset['kind']=='image' else '语音转写，可能存在识别误差'
            content += f"\n\n[附件{index}：{label}]\n{asset['description']}"
        if len(content)>16000:
            raise ValueError('配文和附件内容过长，请分开发送')
        return content, {'text':text,'attachments':public}

    def bind(self, user, message_id, metadata):
        if metadata is None:
            return
        old = self.conn.execute('SELECT media_json FROM conversation_log WHERE id=? AND user_id=?',(message_id,user)).fetchone()
        if old is None:
            raise PermissionError('消息不存在')
        if old[0] != '{}' and json.loads(old[0]) != metadata:
            raise ValueError('同一消息标识不能用于不同附件')
        for asset in metadata['attachments']:
            row = self.owned(user,asset['id'])
            if row['message_id'] not in (None,message_id):
                raise ValueError('附件已用于其他消息，请重新选择')
            self.conn.execute('UPDATE media_asset SET message_id=? WHERE id=?',(message_id,asset['id']))
        self.conn.execute('UPDATE conversation_log SET media_json=? WHERE id=?',
                          (json.dumps(metadata,ensure_ascii=False),message_id))

    def image_parts(self, user, messages, limit=4):
        parts = []
        for message in reversed(messages):
            for asset in message.get('attachments',[]):
                if asset['kind']!='image' or len(parts)>=limit*2:
                    continue
                row = self.owned(user,asset['id'])
                if row['message_id']!=message['id']:
                    raise PermissionError('附件与消息不匹配')
                data = base64.b64encode(self.path(row['id']).read_bytes()).decode()
                parts.extend([{'type':'text','text':f"以下图片属于消息 {message['id']}"},
                              {'type':'image_url','image_url':{'url':'data:image/jpeg;base64,'+data}}])
        return parts

    def cleanup(self):
        with transaction(self.conn):
            self.conn.execute("DELETE FROM media_asset WHERE message_id IS NULL AND lease_until<? AND created_at<datetime('now','-1 day')",(time.time(),))
        for row in self.conn.execute('SELECT id FROM media_garbage LIMIT 100').fetchall():
            self.path(row['id']).unlink(missing_ok=True)
            self.path(row['id'],True).unlink(missing_ok=True)
            with transaction(self.conn):
                self.conn.execute('DELETE FROM media_garbage WHERE id=?',(row['id'],))
