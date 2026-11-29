"""config — 配置层。

统一的 dataclass 配置入口，替代散落在各处的硬编码。
通过 AppConfig.from_env() 从环境变量构造（便于测试与部署）。

支持灵活构造：
- AppConfig(db_path, llm=LLMConfig(...), retrieval=RetrievalConfig(...))
- AppConfig(db_path, llm={"api_key":...}, retrieval={"top_k":...})  # dict 也可
- AppConfig.from_env()  # 从环境变量

环境变量：
- COMPANION_DB_PATH             默认 ./companion.db
- COMPANION_TZ_OFFSET_HOURS      默认 8
- COMPANION_RECENT_MESSAGE_LIMIT 默认 20
- OPENAI_API_KEY                 必填（LLM）
- OPENAI_BASE_URL                 必填（LLM）
- OPENAI_MODEL                   必填（LLM）
- OPENAI_TIMEOUT                 默认 60 秒
"""
from __future__ import annotations

import os
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Mapping
from urllib.parse import urlsplit



@dataclass(frozen=True)
class LLMConfig:
    """LLM 调用配置。"""

    api_key: str = ""
    base_url: str = ""
    model: str = ""
    timeout: float = 60.0
    provider: str = "openai_compat"
    stream_usage: bool = True
    reasoning_effort: str = "low"

    def __post_init__(self):
        if self.reasoning_effort not in ('low', 'medium', 'high', 'xhigh', 'max'):
            raise ValueError('COMPANION_REASONING_EFFORT 必须为 low、medium、high、xhigh 或 max')

    @classmethod
    def from_any(cls, value: "LLMConfig | dict | None") -> "LLMConfig":
        """从 dict / LLMConfig / None 构造。"""
        if value is None:
            return cls()
        if isinstance(value, cls):
            return value
        if isinstance(value, dict):
            return cls(**{k: v for k, v in value.items() if k in cls.__dataclass_fields__})
        raise TypeError(f"LLMConfig.from_any: 不支持 {type(value)}")


def _default_retrieval_weights() -> dict[str, float]:
    return {
        "importance": 0.5,
        "recency": 0.2,
        "fts": 0.2,
    }


@dataclass(frozen=True)
class RetrievalConfig:
    """Wiki 检索配置。"""

    weights: dict[str, float] = field(default_factory=_default_retrieval_weights)
    top_k: int = 10

    @classmethod
    def from_any(cls, value: "RetrievalConfig | dict | None") -> "RetrievalConfig":
        """从 dict / RetrievalConfig / None 构造。"""
        if value is None:
            return cls()
        if isinstance(value, cls):
            return value
        if isinstance(value, dict):
            data = {k: v for k, v in value.items() if k in cls.__dataclass_fields__}
            return cls(**data)
        raise TypeError(f"RetrievalConfig.from_any: 不支持 {type(value)}")


@dataclass(frozen=True)
class WebConfig:
    """Web / PWA 前端配置（手机端）。"""

    host: str = "0.0.0.0"
    port: int = 8000
    user: str = ""
    persona: str = ""
    secure_cookie: bool = True
    public_origin: str = ""

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "WebConfig":
        """从环境变量构造。

        环境变量：
        - COMPANION_WEB_HOST   默认 0.0.0.0（允许局域网内手机访问）
        - COMPANION_WEB_PORT   默认 8000
        - COMPANION_WEB_SECURE_COOKIE 默认 1，HTTP 本机开发可显式设 0
        - COMPANION_WEB_ORIGIN 反向代理对外的完整 HTTPS origin
        - COMPANION_WEB_USER   仅为该用户选择默认角色；不能改变登录身份
        - COMPANION_WEB_PERSONA 默认空 = 自动取该用户的第一个 persona
        """
        src = env if env is not None else os.environ
        return cls(
            host=src.get("COMPANION_WEB_HOST", "0.0.0.0"),
            port=int(src.get("COMPANION_WEB_PORT", "8000")),
            user=src.get("COMPANION_WEB_USER", ""),
            persona=src.get("COMPANION_WEB_PERSONA", ""),
            secure_cookie=src.get("COMPANION_WEB_SECURE_COOKIE", "1") != "0",
            public_origin=src.get("COMPANION_WEB_ORIGIN", "").rstrip('/'),
        )


@dataclass(frozen=True)
class BackgroundConfig:
    enabled: bool = True
    memory_message_threshold: int = 12
    memory_idle_seconds: int = 600
    memory_idle_min_messages: int = 3
    memory_max_wait_seconds: int = 86400
    summary_fact_threshold: int = 8
    summary_interval_seconds: int = 21600
    failure_cooldown_seconds: int = 900
    model_thinking: bool = False

    @property
    def external_context_message_limit(self):
        # 跨会话原文补充复用整理条数阈值，调整触发参数时同步调整输入预算。
        return min(40, self.memory_message_threshold * 2)

    def __post_init__(self):
        if min(self.memory_message_threshold,self.memory_idle_seconds,self.memory_idle_min_messages,
               self.memory_max_wait_seconds,self.summary_fact_threshold,self.summary_interval_seconds,self.failure_cooldown_seconds)<1:
            raise ValueError('后台触发阈值必须为正数')


@dataclass(frozen=True)
class MediaConfig:
    speech_api_key: str = ""
    speech_mode: str = 'flash'
    speech_url: str = ''
    speech_model: str = 'bigmodel'
    speech_resource_id: str = ''
    tts_api_key: str = ''
    tts_url: str = 'https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming'
    tts_model: str = 'doubao-seed-tts-3.0'
    tts_language: str = 'zh'
    tts_voices: list[dict] | None = None
    tts_voice_id: str = 'multi_female_tuanzi_v3_uranus_bigtts'
    tts_instructions: str = ''
    tts_clone_api_key: str = ''
    tts_clone_url: str = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional'
    tts_clone_model: str = 'seed-tts-2.0-standard'
    tts_clone_resource_id: str = 'seed-icl-2.0'
    daily_tts_characters: int = 2000
    max_tts_characters: int = 1200
    max_images: int = 4
    max_audio_seconds: int = 60
    max_upload_bytes: int = 12 * 1024 * 1024
    daily_audio_seconds: int = 600
    daily_image_calls: int = 30

    def __post_init__(self):
        if min(self.daily_audio_seconds, self.daily_image_calls,self.daily_tts_characters) < 0:
            raise ValueError('附件每日额度不能为负数，0 表示关闭对应处理')
        if self.tts_model=='doubao-seed-tts-3.0' and self.tts_language in ('zh-CN','en-US'):
            object.__setattr__(self,'tts_language',{'zh-CN':'zh','en-US':'en'}[self.tts_language])
        if self.max_tts_characters<1:
            raise ValueError('单条语音合成字数上限必须大于0')
        if self.speech_mode not in ('flash','streaming'):
            raise ValueError('COMPANION_SPEECH_MODE 必须为 flash 或 streaming')
        if len(self.tts_instructions)>160:
            raise ValueError('语音表达指令最多160字')
        for value,schemes,label in [(self.speech_url, ('wss',) if self.speech_mode=='streaming' else ('https',), 'COMPANION_SPEECH_URL'),
                                    (self.tts_url, ('https',), 'COMPANION_TTS_URL'),
                                    (self.tts_clone_url, ('https',), 'COMPANION_TTS_CLONE_URL')]:
            if not value:continue
            url=urlsplit(value.replace('{voice_id}','voice'))
            if url.scheme not in schemes or not url.hostname or url.username or url.password or url.fragment or any(c.isspace() for c in value):
                raise ValueError(label+' 地址格式无效或协议不匹配')
        if not self.tts_url or '{' in self.tts_url.replace('{voice_id}','') or '}' in self.tts_url.replace('{voice_id}',''):
            raise ValueError('COMPANION_TTS_URL 仅支持 {voice_id} 占位符')
        if not self.tts_model.strip() or not self.speech_model.strip() or not self.tts_language.strip():
            raise ValueError('语音模型和合成语种不能为空')
        if not self.tts_clone_url or any(c in self.tts_clone_url for c in '{}') or not self.tts_clone_model.strip() or not self.tts_clone_resource_id.strip():
            raise ValueError('复刻合成地址、模型和资源ID不能为空，地址不支持占位符')
        if any(c in self.speech_resource_id+self.tts_clone_resource_id for c in '\r\n'):
            raise ValueError('语音资源ID不能包含换行')
        if self.tts_voices is not None:
            if not isinstance(self.tts_voices,list) or len(self.tts_voices)>100:
                raise ValueError('COMPANION_TTS_VOICES 必须是最多100项的JSON列表')
            seen=set()
            for item in self.tts_voices:
                if not isinstance(item,dict) or any(not isinstance(item.get(k),str) or not item[k].strip() or len(item[k])>limit for k,limit in [('id',160),('name',40)]):
                    raise ValueError('每个音色需要有效的 id 和 name')
                if item['id'] in seen:raise ValueError('音色ID不能重复')
                seen.add(item['id'])
                if item.get('engine','tts3') not in ('tts3','icl2'):
                    raise ValueError('音色 engine 仅支持 tts3 或 icl2')
                preview_url=item.get('preview_url','')
                if not isinstance(preview_url,str):raise ValueError('试听地址必须是HTTPS地址')
                if preview_url:
                    preview=urlsplit(preview_url)
                    if preview.scheme!='https' or not preview.hostname or preview.username or preview.password or preview.fragment or any(c.isspace() for c in preview_url):
                        raise ValueError('试听地址必须是HTTPS地址')


@dataclass(frozen=True)
class AccountLimitsConfig:
    daily_messages: int = 200
    concurrent_replies: int = 2

    def __post_init__(self):
        if any(type(value) is not int or value < 0 for value in (self.daily_messages, self.concurrent_replies)):
            raise ValueError('账号额度不能为负数，0 表示不限')


class AppConfig:
    """全局应用配置（不可变）。

    支持灵活构造：
    - AppConfig(db_path, llm=LLMConfig(...), retrieval=RetrievalConfig(...))
    - AppConfig(db_path, llm={"api_key":...}, retrieval={"top_k":...})  # dict 也可
    - AppConfig.from_env()  # 从环境变量
    """

    __slots__ = (
        "db_path", "tz_offset_hours", "recent_message_limit",
        "history_max_messages", "llm", "retrieval", "check_same_thread",
        "idle_session_minutes",
        "extraction_timeout",
        "background",
        "push_subject",
        "account_limits",
        "media",
    )

    def __init__(
        self,
        db_path: Path | str,
        tz_offset_hours: int = 8,
        recent_message_limit: int = 20,
        history_max_messages: int = 50,
        llm: LLMConfig | dict | None = None,
        retrieval: RetrievalConfig | dict | None = None,
        check_same_thread: bool = False,
        idle_session_minutes: int = 120,
        extraction_timeout: float = 120.0,
        background: BackgroundConfig | dict | None = None,
        push_subject: str = "",
        account_limits: AccountLimitsConfig | dict | None = None,
        media: MediaConfig | dict | None = None,
    ):
        self.db_path = Path(db_path)
        self.tz_offset_hours = tz_offset_hours
        self.recent_message_limit = recent_message_limit
        # Chat LLM 拼 prompt 时取的最大消息条数（防止 context 无限增长）
        self.history_max_messages = history_max_messages
        self.llm = LLMConfig.from_any(llm)
        self.retrieval = RetrievalConfig.from_any(retrieval)
        # 跨线程共用同一条连接（会话自动关闭的后台线程也要用）。
        # SQLite 本身是 serialized 模式（threadsafety=3），跨线程安全。
        self.check_same_thread = check_same_thread
        # 空闲多久自动判定为"上一个 session 已结束"（分钟）。
        # 0 = 关闭这一空闲边界判定；独立记忆调度仍由 background 配置控制。
        self.idle_session_minutes = idle_session_minutes
        if not 0 < extraction_timeout < float('inf'):
            raise ValueError('extraction_timeout 必须为有限正数')
        self.extraction_timeout = extraction_timeout
        self.background=background if isinstance(background,BackgroundConfig) else BackgroundConfig(**(background or {}))
        self.push_subject = push_subject.strip()
        self.account_limits = account_limits if isinstance(account_limits, AccountLimitsConfig) else AccountLimitsConfig(**(account_limits or {}))
        self.media = media if isinstance(media, MediaConfig) else MediaConfig(**(media or {}))

    @classmethod
    def from_env(
        cls,
        env: Mapping[str, str] | None = None,
        dotenv_path: Path | str | None = ".env",
    ) -> "AppConfig":
        """从环境变量构造 AppConfig（自动加载 .env 文件）。

        流程：
        1. 如果存在 .env，用 python-dotenv 加载（不覆盖已设置的 os.environ）
        2. 从 os.environ 读取配置

        Args:
            env: 自定义 env 映射（默认 os.environ），便于测试
            dotenv_path: .env 文件路径。传 None 跳过加载；传 ".env" 是默认。

        Returns:
            AppConfig 实例
        """
        # 1. 自动加载 .env（如果存在 + python-dotenv 可用）
        if dotenv_path is not None:
            try:
                from dotenv import load_dotenv
                load_dotenv(dotenv_path=dotenv_path, override=False)
            except ImportError:
                # python-dotenv 未安装——降级到只用 os.environ
                pass

        # 2. 读 os.environ
        env_source = env if env is not None else os.environ
        # 默认 DB 路径放在 ./memory/ 子目录（gitignored），便于集中管理运行时产物
        return cls(
            db_path=Path(env_source.get("COMPANION_DB_PATH", "./memory/companion.db")),
            tz_offset_hours=int(env_source.get("COMPANION_TZ_OFFSET_HOURS", "8")),
            recent_message_limit=int(env_source.get("COMPANION_RECENT_MESSAGE_LIMIT", "20")),
            history_max_messages=int(env_source.get("COMPANION_HISTORY_MAX", "50")),
            idle_session_minutes=int(env_source.get("COMPANION_IDLE_MINUTES", "120")),
            extraction_timeout=float(env_source.get("COMPANION_EXTRACTION_TIMEOUT", "120")),
            push_subject=env_source.get('COMPANION_PUSH_SUBJECT', ''),
            media=MediaConfig(speech_api_key=env_source.get('COMPANION_SPEECH_API_KEY', ''),
                speech_mode=env_source.get('COMPANION_SPEECH_MODE','flash'),
                speech_url=env_source.get('COMPANION_SPEECH_URL','').strip(),
                speech_model=env_source.get('COMPANION_SPEECH_MODEL','bigmodel').strip(),
                speech_resource_id=env_source.get('COMPANION_SPEECH_RESOURCE_ID','').strip(),
                tts_api_key=env_source.get('COMPANION_TTS_API_KEY',''),
                tts_url=env_source.get('COMPANION_TTS_URL','https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming').strip(),
                tts_model=env_source.get('COMPANION_TTS_MODEL','doubao-seed-tts-3.0').strip(),
                tts_language=env_source.get('COMPANION_TTS_LANGUAGE','zh').strip(),
                tts_voices=json.loads(env_source['COMPANION_TTS_VOICES']) if env_source.get('COMPANION_TTS_VOICES','').strip() else None,
                tts_voice_id=env_source.get('COMPANION_TTS_VOICE_ID','multi_female_tuanzi_v3_uranus_bigtts').strip(),
                tts_instructions=env_source.get('COMPANION_TTS_INSTRUCTIONS',''),
                tts_clone_api_key=env_source.get('COMPANION_TTS_CLONE_API_KEY',''),
                tts_clone_url=env_source.get('COMPANION_TTS_CLONE_URL','https://openspeech.bytedance.com/api/v3/tts/unidirectional').strip(),
                tts_clone_model=env_source.get('COMPANION_TTS_CLONE_MODEL','seed-tts-2.0-standard').strip(),
                tts_clone_resource_id=env_source.get('COMPANION_TTS_CLONE_RESOURCE_ID','seed-icl-2.0').strip(),
                daily_tts_characters=int(env_source.get('COMPANION_DAILY_TTS_CHARACTERS','2000')),
                max_tts_characters=int(env_source.get('COMPANION_MAX_TTS_CHARACTERS','1200')),
                daily_audio_seconds=int(env_source.get('COMPANION_DAILY_AUDIO_SECONDS', '600')),
                daily_image_calls=int(env_source.get('COMPANION_DAILY_IMAGE_CALLS', '30'))),
            account_limits=AccountLimitsConfig(
                daily_messages=int(env_source.get('COMPANION_DAILY_MESSAGES', '200')),
                concurrent_replies=int(env_source.get('COMPANION_CONCURRENT_REPLIES', '2')),
            ),
            background=BackgroundConfig(
                enabled=env_source.get('COMPANION_AUTO_MEMORY','1').lower() not in ('0','false','off'),
                memory_message_threshold=int(env_source.get('COMPANION_MEMORY_TRIGGER_MESSAGES','12')),
                memory_idle_seconds=int(env_source.get('COMPANION_MEMORY_IDLE_SECONDS','600')),
                memory_idle_min_messages=int(env_source.get('COMPANION_MEMORY_IDLE_MIN_MESSAGES','3')),
                memory_max_wait_seconds=int(env_source.get('COMPANION_MEMORY_MAX_WAIT_SECONDS','86400')),
                summary_fact_threshold=int(env_source.get('COMPANION_SUMMARY_TRIGGER_FACTS','8')),
                summary_interval_seconds=int(env_source.get('COMPANION_SUMMARY_INTERVAL_SECONDS','21600')),
                failure_cooldown_seconds=int(env_source.get('COMPANION_TASK_RETRY_COOLDOWN_SECONDS','900')),
                model_thinking=env_source.get('COMPANION_BACKGROUND_THINKING','0').lower() in ('1','true','on')),
            llm=LLMConfig(
                api_key=env_source.get("OPENAI_API_KEY", ""),
                base_url=env_source.get("OPENAI_BASE_URL", ""),
                # 模型名优先用 COMPANION_LLM_MODEL，回退到 OPENAI_MODEL（兼容）
                model=env_source.get("COMPANION_LLM_MODEL") or env_source.get("OPENAI_MODEL", ""),
                timeout=float(env_source.get("OPENAI_TIMEOUT", "60")),
                stream_usage=env_source.get('COMPANION_STREAM_USAGE','1').lower() not in ('0','false','off'),
                reasoning_effort=env_source.get('COMPANION_REASONING_EFFORT','low').strip().lower(),
            ),
        )

    def __repr__(self) -> str:
        return (
            f"AppConfig(db_path={self.db_path}, tz_offset_hours={self.tz_offset_hours}, "
            f"recent_message_limit={self.recent_message_limit}, llm={self.llm}, retrieval={self.retrieval})"
        )

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, AppConfig):
            return NotImplemented
        return (
            self.db_path == other.db_path
            and self.tz_offset_hours == other.tz_offset_hours
            and self.recent_message_limit == other.recent_message_limit
            and self.llm == other.llm
            and self.retrieval == other.retrieval
            and self.check_same_thread == other.check_same_thread
        )


__all__ = ["LLMConfig", "RetrievalConfig", "WebConfig", "BackgroundConfig", "AppConfig"]
