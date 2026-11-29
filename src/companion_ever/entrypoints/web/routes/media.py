"""Authenticated, bounded uploads; files never enter the public static directory."""
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool
import time

from companion_ever.infrastructure.database.connection import transaction
from companion_ever.accounts.usage import LimitExceeded

router=APIRouter(prefix='/api/media')


def target(request):
    return request.app.state.ctx.services.media, request.state.account['user_id']


@router.get('/config')
def config(request:Request):
    svc,user=target(request)
    return {'audio_enabled':bool(svc.config.speech_api_key and svc.config.daily_audio_seconds),
            'tts_enabled':svc.voice.configured,
            'max_images':svc.config.max_images,'max_audio_seconds':svc.config.max_audio_seconds,
            'usage':svc.usage(user)}


@router.get('/voices')
def voice_catalogue(request:Request):
    svc,_=target(request)
    return svc.voice.catalogue()


@router.get('/replies/{message_id}/voice')
def reply_voice(request:Request,message_id:int):
    svc,user=target(request)
    try:return svc.voice.state(user,message_id)
    except LookupError as exc:raise HTTPException(404,str(exc)) from exc


@router.post('/replies/{message_id}/voice')
def create_reply_voice(request:Request,message_id:int):
    svc,user=target(request)
    try:return svc.voice.request(user,message_id)
    except LimitExceeded:raise
    except LookupError as exc:raise HTTPException(404,str(exc)) from exc
    except ValueError as exc:raise HTTPException(409,str(exc)) from exc


@router.post('')
async def upload(request:Request,kind:str,persona_id:str='',conversation_id:int|None=None):
    svc,user=target(request)
    def resolve():
        if conversation_id is not None:
            svc.scope(user,conversation_id)
            return conversation_id
        svc.conversations.authorizer.require_persona(user,persona_id)
        return svc.conversations.conv_repo.ensure_conversation(user,persona_id)
    cid=await run_in_threadpool(resolve)
    data=bytearray()
    async for chunk in request.stream():
        if len(chunk)>svc.config.max_upload_bytes-len(data):
            raise HTTPException(413,'单个附件须小于12MB')
        data.extend(chunk)
    try:
        return await run_in_threadpool(svc.upload,user,cid,request.headers.get('x-upload-id',''),kind,bytes(data))
    except ValueError as exc:
        # Preserve the global daily limit handler.
        from companion_ever.accounts.usage import LimitExceeded
        if isinstance(exc,LimitExceeded):raise
        raise HTTPException(400,str(exc)) from exc


@router.get('/{asset_id}')
def status(request:Request,asset_id:str):
    svc,user=target(request)
    try:return svc.public(svc.owned(user,asset_id))
    except LookupError as exc:raise HTTPException(404,str(exc)) from exc


@router.post('/{asset_id}/prepare')
def prepare(request:Request,asset_id:str):
    svc,user=target(request)
    try:return svc.prepare(user,asset_id)
    except LookupError as exc:raise HTTPException(404,str(exc)) from exc
    except ValueError as exc:
        from companion_ever.accounts.usage import LimitExceeded
        if isinstance(exc,LimitExceeded):raise
        raise HTTPException(409,str(exc)) from exc


@router.get('/{asset_id}/file')
def file(request:Request,asset_id:str,thumbnail:bool=False):
    svc,user=target(request)
    try:row=svc.owned(user,asset_id)
    except LookupError as exc:raise HTTPException(404,str(exc)) from exc
    thumbnail=thumbnail and row['kind']=='image'
    path=svc.path(asset_id,thumbnail)
    if not path.is_file():raise HTTPException(404,'附件文件不存在')
    return FileResponse(path,media_type='image/jpeg' if thumbnail else row['mime'],
                        headers={'Cache-Control':'private, no-store'})


@router.delete('/{asset_id}')
def discard(request:Request,asset_id:str):
    svc,user=target(request)
    with transaction(svc.conn):
        row=svc.owned(user,asset_id)
        if row['message_id'] is not None:raise HTTPException(409,'已发送附件随聊天记录保留')
        if row['lease_until']>time.time():raise HTTPException(409,'附件正在识别，请稍后移除')
        svc.conn.execute('DELETE FROM media_asset WHERE id=?',(asset_id,))
    return {'deleted':True}
