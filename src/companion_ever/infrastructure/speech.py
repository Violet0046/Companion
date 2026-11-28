"""Volcano recording-file recognition for bounded, mono PCM WAV uploads."""
import base64
import uuid

import httpx


class SpeechRecognizer:
    def __init__(self, api_key):
        self.api_key = api_key

    def transcribe(self, data):
        if not self.api_key:
            raise ValueError('服务器尚未配置语音识别')
        try:
            response = httpx.post(
                'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash',
                headers={'X-Api-Key': self.api_key, 'X-Api-Resource-Id': 'volc.bigasr.auc_turbo',
                         'X-Api-Request-Id': uuid.uuid4().hex, 'X-Api-Sequence': '-1'},
                json={'user': {'uid': 'companion'}, 'audio': {'data': base64.b64encode(data).decode(),
                      'format':'wav','rate':16000,'bits':16,'channel':1},
                      'request': {'model_name': 'bigmodel', 'enable_itn': True, 'enable_punc': True}},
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
