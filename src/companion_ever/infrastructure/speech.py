"""Volcano recording-file recognition for bounded, mono PCM WAV uploads."""
import base64
import uuid
import gzip
import io
import json
import struct
import threading
import time
import wave
import re
from urllib.parse import quote

import httpx


class SpeechError(ValueError):
    """Only local, safe descriptions cross the service boundary."""
    def __init__(self,message,**details):
        super().__init__(message)
        self.details={k:v for k,v in details.items() if v is not None}


def tts_error(event, status=None, headers=None, secret=''):
    error=event.get('error',{}) if isinstance(event,dict) else {}
    if not isinstance(error,dict):error={}
    messages={
        'invalid_api_key':'语音Key无效，请核对豆包语音项目中的Key',
        'missing_api_key':'请求缺少语音Key','unauthorized':'语音Key未通过认证',
        'invalid_authorization_header':'语音鉴权格式不正确',
        'insufficient_credits':'语音账户可用额度不足',
        'voice_access_denied':'当前项目未获所选音色的调用权限',
        'model_access_denied':'当前项目未开通所选语音模型',
        'insufficient_permissions':'当前语音项目缺少调用权限','forbidden':'当前项目未获语音服务调用权限',
        'voice_not_found':'服务未找到所选音色','invalid_voice_id':'音色ID不符合接口要求',
        'model_not_found':'服务未找到所选模型','unsupported_model':'当前接口不支持所选模型',
        'invalid_parameters':'语音请求参数不符合接口要求','missing_required_field':'语音请求缺少必填参数',
        'invalid_voice_settings':'语音表达设置不符合接口要求','invalid_output_format':'音频输出格式参数不符合接口要求',
        'text_too_long':'待合成文字超过服务限制','empty_text':'待合成文字为空','invalid_text':'待合成文字不符合服务要求',
        'rate_limit_exceeded':'语音请求过于频繁，请稍后重试','concurrent_limit_exceeded':'语音服务并发额度已满，请稍后重试',
        'internal_error':'语音服务内部错误，请稍后重试',
    }
    code=error.get('code')
    # Do not echo free-form provider messages: they may include text or credentials.
    if not isinstance(code,str) or code not in messages:code='provider_error'
    message=messages.get(code,{401:'语音Key未通过认证',402:'语音账户可用额度不足',403:'语音服务权限不足',
        404:'语音接口、模型或音色不存在',429:'语音服务请求限额已满'}.get(status,'语音服务拒绝请求'))
    details={'provider_code':code,'http_status':status}
    for key,value in [('request_id',error.get('request_id') or (headers or {}).get('x-tt-logid')),
                      ('param',error.get('param'))]:
        if isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9_.\[\]-]{1,128}',value) and (not secret or secret not in value):details[key]=value
    return SpeechError(message+'（'+code+'）',**details)


class SpeechRecognizer:
    def __init__(self, api_key, mode='flash', *, url='', model='bigmodel', resource_id=''):
        self.api_key = api_key
        self.mode=mode
        self.url=url or ('wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream' if mode=='streaming' else
                         'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash')
        self.model=model
        self.resource_id=resource_id or ('volc.seedasr.sauc.duration' if mode=='streaming' else 'volc.bigasr.auc_turbo')

    def transcribe(self, data):
        if not self.api_key:
            raise ValueError('服务器尚未配置语音识别')
        if self.mode=='streaming':
            return self._streaming(data)
        try:
            response = httpx.post(
                self.url,
                headers={'X-Api-Key': self.api_key, 'X-Api-Resource-Id': self.resource_id,
                         'X-Api-Request-Id': uuid.uuid4().hex, 'X-Api-Sequence': '-1'},
                json={'user': {'uid': 'companion'}, 'audio': {'data': base64.b64encode(data).decode(),
                      'format':'wav','rate':16000,'bits':16,'channel':1},
                      'request': {'model_name': self.model, 'enable_itn': True, 'enable_punc': True}},
                timeout=60,
            )
            response.raise_for_status()
            if response.headers.get('X-Api-Status-Code', '20000000') != '20000000':
                raise ValueError('语音识别服务未完成识别，请检查服务配置后重试')
            text = response.json().get('result', {}).get('text', '').strip()
        except (httpx.HTTPError, KeyError, TypeError, ValueError, AttributeError) as exc:
            raise ValueError('语音识别服务暂不可用，请稍后重试') from exc
        if not text:
            raise ValueError('没有识别出语音，请确认录音中有清晰说话声')
        return text

    def _streaming(self,data):
        # The browser still records a message first. This is not a realtime call UI.
        try:
            from websockets.sync.client import connect
            from websockets.exceptions import WebSocketException
        except ImportError:
            raise SpeechError('语音识别依赖未安装，请先在服务器更新项目依赖') from None
        stop=threading.Event();sender=None
        try:
            with wave.open(io.BytesIO(data)) as audio:
                pcm=audio.readframes(audio.getnframes())
            request={'user':{'uid':'companion'},'audio':{'format':'pcm','codec':'raw','rate':16000,'bits':16,'channel':1},
                     'request':{'model_name':self.model,'enable_itn':True,'enable_punc':True}}
            headers={'X-Api-Key':self.api_key,'X-Api-Resource-Id':self.resource_id,
                     'X-Api-Request-Id':str(uuid.uuid4()),'X-Api-Sequence':'-1'}
            deadline=time.monotonic()+60
            with connect(self.url,additional_headers=headers,
                         open_timeout=10,close_timeout=2,max_size=4*1024*1024) as socket:
                socket.send(asr_packet(1,json.dumps(request).encode(),json_payload=True))
                def send_audio():
                    try:
                        for offset in range(0,len(pcm),6400):
                            if stop.is_set():break
                            last=offset+6400>=len(pcm)
                            socket.send(asr_packet(2,pcm[offset:offset+6400],last=last))
                            if not last and stop.wait(.1):break
                    except Exception:
                        stop.set();socket.close()
                sender=threading.Thread(target=send_audio,daemon=True,name='asr-audio')
                sender.start()
                while time.monotonic()<deadline:
                    body,last=asr_response(socket.recv(timeout=min(15,max(.1,deadline-time.monotonic()))))
                    if body.get('code') not in (None,0,1000,20000000):raise SpeechError('语音识别服务未能完成识别')
                    if last:
                        text=body.get('result',{}).get('text','').strip()
                        if not text:raise SpeechError('没有识别出说话声，请重新录制')
                        return text
                raise SpeechError('语音识别超时，请稍后重试')
        except SpeechError:
            raise
        except (WebSocketException,TimeoutError,OSError,ValueError,TypeError,AttributeError,struct.error):
            raise SpeechError('流式语音识别暂不可用，请检查语音Key、服务配置及开通权限') from None
        finally:
            stop.set()
            if sender is not None:sender.join(timeout=2)


def asr_packet(kind,payload,*,json_payload=False,last=False):
    compressed=gzip.compress(payload)
    return bytes([0x11,(kind<<4)|(2 if last else 0),0x11 if json_payload else 0x01,0])+struct.pack('>I',len(compressed))+compressed


def asr_response(frame):
    if not isinstance(frame,bytes) or len(frame)<8 or frame[0]>>4!=1:
        raise SpeechError('语音识别响应格式无效')
    offset=(frame[0]&15)*4;kind=frame[1]>>4;flags=frame[1]&15
    if offset<4 or kind not in (9,15):raise SpeechError('语音识别响应格式无效')
    if kind==15:raise SpeechError('语音识别服务拒绝请求，请检查开通权限及录音格式')
    if flags&1:offset+=4
    if offset+4>len(frame):raise SpeechError('语音识别响应不完整')
    length=struct.unpack('>I',frame[offset:offset+4])[0];payload=frame[offset+4:]
    if len(payload)!=length or frame[2]>>4!=1 or frame[2]&15 not in (0,1):
        raise SpeechError('语音识别响应格式无效')
    if frame[2]&15:payload=gzip.decompress(payload)
    if len(payload)>1024*1024:raise SpeechError('语音识别响应过长')
    body=json.loads(payload)
    if not isinstance(body,dict):raise SpeechError('语音识别响应格式无效')
    return body,bool(flags&2)


class SpeechSynthesizer:
    def __init__(self,api_key,*,url='https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming',
                 model='doubao-seed-tts-3.0',language='zh'):
        self.api_key=api_key.strip()
        self.url=url;self.model=model
        self.language={'zh-CN':'zh','en-US':'en'}.get(language,language) if model=='doubao-seed-tts-3.0' else language

    def synthesize(self,text,voice_id,instructions=''):
        if not self.api_key:raise SpeechError('服务器尚未配置语音合成')
        payload={'text':text,'model_id':self.model,'language_code':self.language,
                 'output_format':{'format':'mp3','sample_rate':24000,'bit_rate':64000},
                 'enable_markdown_filter':True,'enable_subtitle':False}
        if instructions.strip():payload['voice_settings']={'instructions':[instructions.strip()]}
        data=bytearray();finished=False;deadline=time.monotonic()+60
        try:
            with httpx.stream('POST',self.url.replace('{voice_id}',quote(voice_id,safe='')),
                              headers={'X-Api-Key':self.api_key,'X-Request-Id':str(uuid.uuid4())},json=payload,timeout=20) as response:
                if response.is_error:
                    raw=bytearray()
                    for chunk in response.iter_bytes():
                        raw.extend(chunk)
                        if len(raw)>65536:break
                    try:event=json.loads(raw)
                    except (ValueError,TypeError):event={}
                    raise tts_error(event,response.status_code,response.headers,self.api_key)
                for line in response.iter_lines():
                    if time.monotonic()>deadline:raise SpeechError('语音合成超时，请稍后重试')
                    if not line.strip():continue
                    if len(line)>1024*1024:raise SpeechError('语音合成响应过长')
                    event=json.loads(line)
                    if event.get('event')=='audio':
                        data.extend(base64.b64decode(event['audio'],validate=True))
                        if len(data)>12*1024*1024:raise SpeechError('合成语音超过文件大小限制')
                    elif event.get('event')=='final':
                        if event.get('reason')!='TTS_STREAM_FINAL_REASON_CLOSED':raise SpeechError('语音合成未正常结束')
                        finished=True;break
                    elif event.get('event')=='error':raise tts_error(event,response.status_code,response.headers,self.api_key)
        except SpeechError:raise
        except (httpx.HTTPError,ValueError,KeyError,TypeError,AttributeError):
            raise SpeechError('语音合成服务暂不可用，请检查TTS Key、模型、音色及服务开通状态') from None
        if not finished or not data:raise SpeechError('语音合成响应不完整，请重试')
        return bytes(data)


def clone_tts_error(event, status=None, headers=None, secret=''):
    event=event if isinstance(event,dict) else {}
    detail=next((event[k] for k in ('error','header') if isinstance(event.get(k),dict)),event)
    detail=dict(detail)
    if not detail.get('request_id') and detail.get('reqid'):detail['request_id']=detail['reqid']
    parsed=tts_error({'error':detail},status,headers,secret)
    raw_code=detail.get('code')
    code=str(raw_code) if type(raw_code) is int else raw_code.strip() if isinstance(raw_code,str) else ''
    if not re.fullmatch(r'\d{1,10}',code):code=parsed.details['provider_code']
    message=detail.get('message','')
    if not message and isinstance(event.get('error'),str):message=event['error']
    local='复刻语音合成未完成，请核对模型、资源ID及服务开通状态'
    if code=='45000030' or isinstance(message,str) and 'requested resource not granted' in message:
        local='当前项目未获复刻服务资源授权，请核对同一项目的声音复刻2.0服务开通状态'
    elif isinstance(message,str) and 'resource ID is mismatched with speaker related resource' in message:
        local='复刻音色与服务资源不匹配，请核对项目、复刻服务开通状态和资源ID'
    elif code!='provider_error' and not code.isdigit():return parsed
    elif status==401:local='复刻语音Key未通过服务商认证'
    elif status==403:local='复刻语音请求被服务商拒绝，请核对项目、音色及资源权限'
    elif code=='45002001':local='过滤后没有可朗读的文字'
    elif status==429:local='复刻语音请求过于频繁，请稍后重试'
    details={**parsed.details,'provider_code':code}
    logid=(headers or {}).get('x-tt-logid')
    if isinstance(logid,str) and re.fullmatch(r'[A-Za-z0-9_-]{1,128}',logid) and (not secret or secret not in logid):
        details['provider_logid']=logid
    if isinstance(message,str) and '[resource_id=volc.seedicl.default]' in message:
        details['provider_resource_id']='volc.seedicl.default'
    return SpeechError(local+('（'+code+'）' if code!='provider_error' else ''),**details)


class ClonedSpeechSynthesizer:
    """ICL2 HTTP Chunked JSON; distinct from TTS3's event/audio/final protocol."""
    def __init__(self,api_key,*,url='https://openspeech.bytedance.com/api/v3/tts/unidirectional',
                 model='seed-tts-2.0-standard',resource_id='seed-icl-2.0'):
        self.api_key=api_key.strip();self.url=url;self.model=model;self.resource_id=resource_id

    def synthesize(self,text,voice_id,instructions=''):
        if not self.api_key:raise SpeechError('服务器尚未配置复刻语音合成Key')
        params={'text':text,'speaker':voice_id,'model':self.model,
                'audio_params':{'format':'mp3','sample_rate':24000,'bit_rate':64000}}
        if instructions.strip() and self.model=='seed-tts-2.0-expressive':
            params['additions']=json.dumps({'context_texts':[instructions.strip()]},ensure_ascii=False)
        payload={'user':{'uid':uuid.uuid4().hex},'req_params':params}
        headers={'X-Api-Key':self.api_key,'X-Api-Resource-Id':self.resource_id,'X-Api-Request-Id':str(uuid.uuid4())}
        data=bytearray();finished=False;deadline=time.monotonic()+60
        try:
            with httpx.stream('POST',self.url,headers=headers,json=payload,timeout=20) as response:
                if response.is_error:
                    raw=bytearray()
                    for chunk in response.iter_bytes():
                        raw.extend(chunk)
                        if len(raw)>65536:break
                    try:event=json.loads(raw)
                    except (ValueError,TypeError):event={}
                    raise clone_tts_error(event,response.status_code,response.headers,self.api_key)
                for line in response.iter_lines():
                    if time.monotonic()>deadline:raise SpeechError('复刻语音合成超时，请稍后重试')
                    if not line.strip():continue
                    if len(line)>1024*1024:raise SpeechError('复刻语音合成响应过长')
                    event=json.loads(line)
                    if type(event.get('code')) is not int or event['code'] not in (0,20000000):
                        raise clone_tts_error(event,response.status_code,response.headers,self.api_key)
                    if event['code']==20000000:finished=True;break
                    if event.get('data'):
                        data.extend(base64.b64decode(event['data'],validate=True))
                        if len(data)>12*1024*1024:raise SpeechError('合成语音超过文件大小限制')
        except SpeechError:raise
        except (httpx.HTTPError,ValueError,KeyError,TypeError,AttributeError):
            raise SpeechError('复刻语音服务暂不可用，请核对复刻Key、资源ID和接口配置') from None
        if not finished or not data:raise SpeechError('复刻语音合成响应不完整，请重试')
        return bytes(data)
