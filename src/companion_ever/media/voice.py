"""Persisted, deduplicated speech for completed character messages."""
from datetime import datetime, timezone
import hashlib
import json
import logging
import os
import threading
import time
import uuid

from companion_ever.accounts.usage import LimitExceeded
from companion_ever.infrastructure.database.connection import transaction
from companion_ever.infrastructure.speech import SpeechError, SpeechSynthesizer, ClonedSpeechSynthesizer
from companion_ever.media.voices import catalogue, voice_engine
from companion_ever.media.audio import mp3_duration
from companion_ever.media.spoken_text import spoken_text


def billed_characters(text,engine='tts3'):
    if engine=='icl2':return len(text)
    # TTS3: Han ideographs count twice; punctuation, kana and letters once.
    return sum(2 if (0x3400<=ord(c)<=0x9fff or 0xf900<=ord(c)<=0xfaff or
                     0x20000<=ord(c)<=0x323af) else 1 for c in text)


class VoiceService:
    def __init__(self,media):
        self.media=media;self.conn=media.conn;self.config=media.config
        self.synthesizer=SpeechSynthesizer(self.config.tts_api_key,url=self.config.tts_url,
                                         model=self.config.tts_model,language=self.config.tts_language)
        self.clone_synthesizer=ClonedSpeechSynthesizer(self.config.tts_clone_api_key.strip() or self.config.tts_api_key,
            url=self.config.tts_clone_url,model=self.config.tts_clone_model,resource_id=self.config.tts_clone_resource_id)
        self.call_logs=None;self._stop=threading.Event();self._thread=None
        self._lock=threading.Lock();self._active=None

    @property
    def configured(self):
        return bool((self.config.tts_api_key.strip() or self.config.tts_clone_api_key.strip()) and self.config.tts_voice_id and self.config.daily_tts_characters)

    def _configured_for(self,voice_id):
        key=(self.config.tts_clone_api_key.strip() or self.config.tts_api_key.strip()) if voice_engine(self.config,voice_id)=='icl2' else self.config.tts_api_key.strip()
        return bool(key and self.config.daily_tts_characters)

    def catalogue(self):
        return {'voices':catalogue(self.config),'default_voice_id':self.config.tts_voice_id}

    def setting(self,user,persona,enabled=None,*,voice_id=None):
        with transaction(self.conn):
            self.media.conversations.authorizer.require_persona(user,persona)
            voices=catalogue(self.config)
            if voice_id is not None:
                if not any(v['id']==voice_id for v in voices):raise ValueError('请选择当前可用的音色')
                self.conn.execute('INSERT INTO user_settings(user_id,persona_id,voice_id) VALUES(?,?,?) '
                    'ON CONFLICT(user_id,persona_id) DO UPDATE SET voice_id=excluded.voice_id,updated_at=CURRENT_TIMESTAMP',
                    (user,persona,voice_id))
            if enabled is not None:
                if enabled and not self.configured:raise ValueError('服务器尚未配置语音合成')
                self.conn.execute('INSERT INTO user_settings(user_id,persona_id,voice_reply) VALUES(?,?,?) '
                    'ON CONFLICT(user_id,persona_id) DO UPDATE SET voice_reply=excluded.voice_reply,updated_at=CURRENT_TIMESTAMP',
                    (user,persona,int(enabled)))
            row=self.conn.execute('SELECT voice_reply,voice_id FROM user_settings WHERE user_id=? AND persona_id=?',(user,persona)).fetchone()
            selected=row['voice_id'] if row and row['voice_id'] else self.config.tts_voice_id
            if row is None or not row['voice_id']:
                self.conn.execute('INSERT INTO user_settings(user_id,persona_id,voice_id) VALUES(?,?,?) '
                    'ON CONFLICT(user_id,persona_id) DO UPDATE SET voice_id=excluded.voice_id', (user,persona,selected))
            resolved=selected
            choice=next((v for v in voices if v['id']==resolved),None)
            if enabled and choice is None:raise ValueError('请先选择当前可用的角色音色')
            if enabled and not self._configured_for(resolved):raise ValueError('服务器尚未配置该音色对应的语音合成Key')
        return {'enabled':bool(row and row['voice_reply']),'configured':self._configured_for(resolved),
                'voice_id':selected,'resolved_voice_id':resolved,'voice_name':choice['name'] if choice else '原音色已停用',
                'voice_available':choice is not None,'default_voice_id':self.config.tts_voice_id,'voices':voices}

    def _message(self,user,mid):
        row=self.conn.execute("SELECT * FROM conversation_log WHERE id=? AND user_id=? AND role='assistant' AND sender_kind='persona'",(mid,user)).fetchone()
        if row is None:raise LookupError('只能为自己的角色回复生成语音')
        self.media.scope(user,row['conversation_id'])
        self.media.conversations.authorizer.require_persona(user,row['sender_id'])
        return dict(row)

    def states(self,user,ids):
        if not ids:return {}
        rows=self.conn.execute('SELECT * FROM voice_reply WHERE user_id=? AND message_id IN ('+','.join('?' for _ in ids)+')',(user,*ids)).fetchall()
        result={}
        for row in rows:
            asset=self.media.public(self.media.owned(user,row['asset_id'])) if row['status']=='ready' and row['asset_id'] else None
            result[row['message_id']]={'status':row['status'],'error':row['error'],'asset':asset,'can_retry':row['status']=='failed' and row['attempt']<3}
        return result

    def state(self,user,mid):
        self._message(user,mid)
        return self.states(user,[mid]).get(mid)

    def request(self,user,mid):
        with transaction(self.conn):
            message=self._message(user,mid)
            old=self.conn.execute('SELECT * FROM voice_reply WHERE message_id=?',(mid,)).fetchone()
            if old and old['status'] in ('ready','running'):return self.states(user,[mid])[mid]
            if not self.configured:raise ValueError('服务器尚未配置语音合成')
            settings=self.setting(user,message['sender_id'])
            if not settings['voice_available']:raise ValueError('该角色的音色已停用，请在角色资料中重新选择')
            if not settings['configured']:raise ValueError('服务器尚未配置该音色对应的语音合成Key')
            text=spoken_text(message['content'])
            if not text:raise ValueError('这条回复只有动作描写，没有可朗读的内容')
            size=billed_characters(text,voice_engine(self.config,settings['resolved_voice_id']))
            if not 0<size<=self.config.max_tts_characters:raise ValueError('这条回复超过单条语音字数上限，请直接阅读文字')
            if old and old['status']=='failed' and old['attempt']>=3:raise LimitExceeded('tts_attempt_limit','这条回复已达到三次合成尝试上限')
            used=self.media.usage(user)
            if used['tts_characters']+size>self.config.daily_tts_characters:
                raise LimitExceeded('tts_daily_limit','今日语音合成字数额度已用完，仍可阅读文字')
            if old:
                self.conn.execute("UPDATE voice_reply SET status='queued',manual=1,error=NULL WHERE message_id=?",(mid,))
            else:
                self.conn.execute('INSERT INTO voice_reply(user_id,conversation_id,message_id,manual) VALUES(?,?,?,1)',(user,message['conversation_id'],mid))
        return self.states(user,[mid])[mid]

    def _fail(self,job,error):
        self.conn.execute("UPDATE voice_reply SET status='failed',error=?,lease_token=NULL,lease_until=0 WHERE id=?",(error,job['id']))

    def _claim(self):
        with transaction(self.conn):
            self.conn.execute("UPDATE voice_reply SET status='failed',error='语音合成中断，可手动重试',lease_token=NULL,lease_until=0 WHERE status='running' AND lease_until<?",(time.time(),))
            row=self.conn.execute("SELECT * FROM voice_reply WHERE status='queued' ORDER BY id LIMIT 1").fetchone()
            if row is None:return None
            job=dict(row)
            try:
                message=self._message(job['user_id'],job['message_id'])
                if not self.configured:raise ValueError('语音合成尚未配置，文字回复已保留')
                settings=self.setting(job['user_id'],message['sender_id'])
                if not settings['voice_available']:raise ValueError('该角色的音色已停用，请在角色资料中重新选择')
                if not settings['configured']:raise ValueError('服务器尚未配置该音色对应的语音合成Key')
                if not job['manual'] and not settings['enabled']:
                    raise ValueError('已关闭该角色的语音回复')
                engine=voice_engine(self.config,settings['resolved_voice_id'])
                model=self.config.tts_clone_model if engine=='icl2' else self.config.tts_model
                text=spoken_text(message['content'])
                if not text:raise ValueError('这条回复只有动作描写，没有可朗读的内容')
                size=billed_characters(text,engine)
                if not 0<size<=self.config.max_tts_characters:raise ValueError('回复超过单条语音字数上限，请阅读文字')
                used=self.media.usage(job['user_id'])
                if used['tts_characters']+size>self.config.daily_tts_characters:raise ValueError('今日语音合成字数额度已用完，文字回复已保留')
                if job['attempt']>=3:raise ValueError('已达到三次合成尝试上限')
            except (ValueError,LookupError,PermissionError) as exc:
                self._fail(job,str(exc));return False
            self.conn.execute('INSERT INTO media_usage(user_id,day,audio_seconds,image_calls,tts_characters) VALUES(?,?,0,0,?)',
                              (job['user_id'],used['day'],size))
            token=uuid.uuid4().hex;digest=hashlib.sha256(message['content'].encode()).hexdigest()
            self.conn.execute("UPDATE voice_reply SET status='running',attempt=attempt+1,voice_id=?,model=?,instructions=?,source_hash=?,lease_token=?,lease_until=? WHERE id=?",
                              (settings['resolved_voice_id'],model,self.config.tts_instructions,digest,token,time.time()+120,job['id']))
            return {**job,'token':token,'text':text,'size':size,'source_hash':digest,
                    'voice_id':settings['resolved_voice_id'],'model':model,'engine':engine,'instructions':self.config.tts_instructions,'persona_id':message['sender_id']}

    def process_one(self):
        with self._lock:
            if self._stop.is_set():return False
            job=self._claim()
            if job is None:return False
            if job is False:return True
            self._active=job
        error=None;details={};created_path=None;started=datetime.now(timezone.utc).isoformat();clock=time.perf_counter()
        try:
            synthesizer=self.clone_synthesizer if job['engine']=='icl2' else self.synthesizer
            data=synthesizer.synthesize(job['text'],job['voice_id'],job['instructions'])
            if not isinstance(data,bytes) or not 0<len(data)<=12*1024*1024:raise SpeechError('合成语音文件无效')
            if self._stop.is_set():return False
            with transaction(self.conn):
                current=self.conn.execute('SELECT * FROM voice_reply WHERE id=? AND lease_token=?',(job['id'],job['token'])).fetchone()
                if current is None:return True
                message=self._message(job['user_id'],job['message_id'])
                if hashlib.sha256(message['content'].encode()).hexdigest()!=job['source_hash']:raise SpeechError('回复文字已变化，请重试')
                asset_id=uuid.uuid4().hex;path=self.media.path(asset_id)
                created_path=path
                self.media.root.mkdir(parents=True,exist_ok=True,mode=0o700)
                try:
                    descriptor=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
                    with os.fdopen(descriptor,'wb') as output:output.write(data)
                    self.conn.execute("INSERT INTO media_asset(id,user_id,conversation_id,message_id,upload_key,source_hash,kind,mime,size,duration,status,origin) "
                        "VALUES(?,?,?,?,?,?,'audio','audio/mpeg',?,?,'ready','tts')",
                        (asset_id,job['user_id'],job['conversation_id'],job['message_id'],'tts:'+str(job['message_id']),job['source_hash'],len(data),mp3_duration(data)))
                    public=self.media.public(self.media.owned(job['user_id'],asset_id))
                    self.conn.execute('UPDATE conversation_log SET media_json=? WHERE id=?',
                                      (json.dumps({'text':message['content'],'attachments':[public]},ensure_ascii=False),job['message_id']))
                    self.conn.execute("UPDATE voice_reply SET status='ready',asset_id=?,error=NULL,lease_token=NULL,lease_until=0 WHERE id=?",(asset_id,job['id']))
                except BaseException:
                    path.unlink(missing_ok=True);raise
        except Exception as exc:
            if created_path is not None:
                try:created_path.unlink(missing_ok=True)
                except OSError:pass
            error=str(exc) if isinstance(exc,SpeechError) else '语音合成未完成，可以重试；文字回复已保留'
            details=exc.details if isinstance(exc,SpeechError) else {}
            if not self._stop.is_set():
                with transaction(self.conn):
                    self.conn.execute("UPDATE voice_reply SET status='failed',error=?,lease_token=NULL,lease_until=0 WHERE id=? AND lease_token=?",(error,job['id'],job['token']))
        finally:
            if self.call_logs is not None:
                self.call_logs.append({'id':'call_'+uuid.uuid4().hex,'started_at':started,'layer':'media','model':job['model'],
                    'purpose':'speech_synthesis','status':'error' if error else 'aborted' if self._stop.is_set() else 'ok',
                    'duration_ms':round((time.perf_counter()-clock)*1000,2),'user_id':job['user_id'],'persona_id':job['persona_id'],
                    'generation_id':None,'job_id':str(job['id']),'attempt_id':job['token'],'attempt':job['attempt']+1,'call_index':1,
                    'input_tokens':None,'output_tokens':None,'cached_input_tokens':None,'tts_characters':job['size'],
                    'voice_id':job['voice_id'],
                    'tts_engine':job['engine'],'resource_id':self.config.tts_clone_resource_id if job['engine']=='icl2' else None,
                    'error':{'kind':'speech_synthesis','message':error,**details} if error else None})
            with self._lock:self._active=None
        return True

    def start(self):
        with self._lock:
            if self._thread and self._thread.is_alive():return
            self._stop.clear();self._thread=threading.Thread(target=self._run,daemon=True,name='voice-replies');self._thread.start()

    def _run(self):
        try:
            while not self._stop.is_set():
                try:
                    if self.process_one():continue
                except Exception:logging.getLogger(__name__).warning('语音任务扫描未完成')
                finally:self.conn.close_current()
                self._stop.wait(1)
        finally:self.conn.close_current()

    def stop(self):
        with self._lock:
            self._stop.set()
            if self._active:
                with transaction(self.conn):
                    self.conn.execute("UPDATE voice_reply SET status='failed',error='语音合成中断，可手动重试',lease_token=NULL,lease_until=0 WHERE id=? AND lease_token=?",
                                      (self._active['id'],self._active['token']))
            thread=self._thread
        if thread and thread is not threading.current_thread():thread.join(timeout=2)
