# 同行（Companion Ever Memory）

带长期记忆的 AI 伴侣应用：Python 服务、SQLite 数据库、Web/PWA 界面，联网调用配置的聊天模型。支持多角色私聊、群聊协调与交棒、消息引用、多条回复、后台恢复、系统通知、笔记与独立摘要，以及角色主动联系。

手机主屏幕应用仍是 PWA：服务端负责模型调用、数据保存和后台任务，手机本地缓存加速显示。当前没有独立原生 App，也尚未接入 Embedding 向量召回或 Rerank。

Web 端应用名叫「同行」，界面里一律用「TA」指代角色——角色可以是任何性别，界面不该替它假定。

业务模块已收敛为 `accounts/`、`characters/`、`conversations/`、`memory/`、`notifications/` 等；`bootstrap/` 装配依赖，`runtime/` 负责后台运行，`infrastructure/` 提供数据库、模型客户端和日志等基础设施，`entrypoints/` 提供 Web 与 CLI 入口。Web 调用业务入口并订阅执行结果。

## 启动

需要 Python 3.10 或更高版本。Windows PowerShell，在项目目录执行：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
# 首次配置时执行；已有 .env 时保留原文件
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# 编辑 .env 中的模型配置，再创建示例用户和角色
.\.venv\Scripts\python.exe -m companion_ever setup --user alice --persona shushu --template hot_girlfriend
.\.venv\Scripts\python.exe -m companion_ever account create --username alice --bind-user alice --permanent
# 仅本机 HTTP 开发；服务器 HTTPS 保持默认安全 Cookie
$env:COMPANION_WEB_SECURE_COOKIE="0"
.\.venv\Scripts\python.exe -m companion_ever serve
```

浏览器打开 `http://127.0.0.1:8000`，使用刚创建的账号登录。模型配置仍是占位值时无法正常生成回复。已有数据升级账号版本时，先备份、更新依赖，再用 `account create --bind-user 原用户ID` 绑定原用户；不要重新 setup。配置说明见 [.env.example](.env.example)，依赖统一在 [pyproject.toml](pyproject.toml) 声明。

配置从工作目录的 `.env` 加载，已设置的进程环境变量优先；相对数据库路径也以工作目录为基准。修改模型、通知或调度参数后重启应用。公网部署使用自己的 HTTPS 入口；仅本机或反向代理时建议将 `COMPANION_WEB_HOST` 显式设为 `127.0.0.1`。应用不依赖 Tailscale。

使用 `MiniMax-M3.1-Flash` 时，统一请求封装默认显式发送 `reasoning_effort: "low"`，避免省略参数后使用供应商的最高思考档位。可通过 `COMPANION_REASONING_EFFORT` 改为 `low`、`medium`、`high`、`xhigh` 或 `max`，覆盖私聊、群聊、主动联系、群协调、整理及摘要的调用。该模型不支持关闭思考，`COMPANION_BACKGROUND_THINKING` 不控制它；其他模型不会自动携带此强度参数。网页「显示思考过程」仅控制展示，关闭它不会减少模型推理。调整后的速度、用量与回答质量仍需实际聊天验证。

### 火山方舟 / 豆包角色模型

沿用现有 OpenAI 兼容客户端，无需安装 `volcengine-python-sdk`。在已有 `.env` 中修改以下三项，其他部署配置保留：

```dotenv
OPENAI_API_KEY=你的方舟项目APIKey
OPENAI_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
COMPANION_LLM_MODEL=你的方舟推理接入点ID
```

`COMPANION_LLM_MODEL` 使用控制台调用示例中的 `ep-...`，也可使用账号已开通的模型 ID（如 `doubao-seed-character-260628`）。`OPENAI_API_KEY` 是兼容接口的通用凭据配置，不限定供应商；不要误填旧供应商的 Key。修改后重启服务；已有进程环境变量会优先于 `.env`。

当前四层共用这一组配置，切换同时影响私聊、群聊、主动联系、整理、摘要与群协调。豆包请求不会携带 MiniMax 专用思考参数；流式用量、独立思考字段和既有输出校验沿用现有客户端。`COMPANION_REASONING_EFFORT` 目前不会控制豆包。接通 API 不代表已验证角色质量和群聊/整理 JSON 稳定性，需实际验收；不合格输出不会绕过校验写入。

### 图片与语音消息

私聊和群聊均可发送图片、文字配图和语音；角色先生成并保存文字，可按需合成语音。输入栏右侧「＋」直接打开系统照片选择入口：iPhone 可选择照片图库、拍照或选取文件，其他设备按其系统提供选项。图片先暂存，可移除或点开预览，点击发送后才进入聊天。预览支持轻点关闭、双击局部放大和双指缩放。左侧可切换「按住说话」，松开发送，上滑取消，离开页面会取消正在录制的语音。键盘发送键发送文字，桌面 Shift+Enter 换行；有配文或附件时也显示小型发送按钮。

图片沿用现有聊天模型，需要模型支持 `image_url` 图片输入，无须新增 Key。浏览器将照片转成最长边2560像素的 JPEG，服务端再校验并去除元数据。每条消息最多4张图片和1段60秒语音，每个上传文件上限12MB。

识别支持两种服务：原有 `flash` 模式接入[录音文件识别极速版 HTTP API](https://docs.volcengine.com/docs/doubao-voice/recording-file-recognition-lite-http?lang=zh)；`streaming` 模式接入[流式语音识别2.0的一句话识别](https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-automatic-speech-recognition-websocket?lang=zh)，需要开通小时版资源 `volc.seedasr.sauc.duration`。默认保留 `flash` 兼容已有部署，新开通截图中“Doubao-流式语音识别”服务时请明确设置 `COMPANION_SPEECH_MODE=streaming`。当前交互仍是录音结束后发送，由服务器将录音分包转写，不实时显示逐字结果，也不接入实时语音交互模型。录音需要 HTTPS 和麦克风权限；浏览器生成单声道16kHz WAV，服务器无须安装 ffmpeg。未填写识别 Key 时文字、图片和已配置的 TTS 不受影响。

默认每个账号每天最多识别600秒语音，生成30次图片说明，可通过 `COMPANION_DAILY_AUDIO_SECONDS`、`COMPANION_DAILY_IMAGE_CALLS` 调整，0 表示关闭对应识别。额度按应用时区零点重置，在服务器持久保存；失败尝试也预扣额度，删除聊天不会返还。已成功的附件重试发送或被多个群成员使用时，不重复识别。额度是调用控制，实际计费以供应商账单为准。网页「我」的用量页显示当日识别时长与图片说明次数，调用记录增加「附件处理」分类，不记录图片、录音或转写正文。

附件处理完成后与消息一起接受入库；处理或网络失败时保留本地待发送消息，可重试。临时文件保存在浏览器 IndexedDB，退出账号会清理。服务端文件在数据库同级的 `media/` 目录，通过登录接口读取，不放入公开静态目录。备份与迁移须同时保存数据库和 `media/`；删除群聊或彻底删除角色时级联清除附件索引，后台清理文件，未发送的服务器附件一天后清理。

使用 nginx 反向代理时，将应用所在 `server` / `location` 的 `client_max_body_size` 设为 `16m`，`proxy_read_timeout` 设为 `90s`，避免代理默认的上传大小和等待限制拦截图片或识别请求。升级需重新安装项目依赖；数据库首次升级会自动生成 `.bak-before-media-...` 备份。

原图只在首次生成图片说明时传给模型；私聊、群聊的即时回复和后续记忆整理都读取数据库中已保存的图片说明与语音转写，不再次携带原图或重新识别。同一图片说明进入后续上下文时仍计入该次请求的文字输入用量。聊天能使用的视觉细节以首次说明为限；原图保留供用户查看。消息原文与识别资料分开标注，保留同一消息 ID 作为记忆证据，图片内容不能直接视为用户的亲身经历。暂不包含图片生成及视频消息。

### Character → TTS-3.0 语音回复

文字及已生成的图片说明进入原有 Character 聊天链路；语音先经过 ASR 转写，再进入同一链路。Character 的已保存回复按需送入 [TTS-3.0 HTTP 语音合成接口](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming?lang=zh)，不发送聊天历史、人设、记忆或模型思考。TTS 只接收待朗读文字和可选的简短表达指令。

合成前用本地规则过滤中英文圆括号中常见的动作、语气描写，例如“（微笑）你好”只朗读“你好”，无需额外模型调用；“明天（周六）见”等普通补充保留。规则不能理解所有文学描写，未识别的旁白可能仍被朗读。原始回复、记忆证据和“转文字”展示完整保留，额度按实际提交合成的文字预扣。仅含已识别动作的回复不发起合成，也不扣TTS额度。规则更新只影响之后生成的音频，已保存的音频继续复用，不自动重新计费。

在对应语音控制台开通“流式语音识别2.0（小时版）”及“Doubao-Seed-TTS-3.0”，取得已授权的 API Key，在服务器 `.env` 配置：

```dotenv
COMPANION_SPEECH_MODE=streaming
COMPANION_SPEECH_API_KEY=你的流式识别Key
COMPANION_TTS_API_KEY=你的TTS3服务Key
```

如果同一个语音 Key 已同时授权这两项服务，可以在两项配置里使用相同值；也可以分别管理。以各服务控制台提供的凭据为准，不填写聊天模型 `ep-...` 接入点 ID。聊天模型的 `OPENAI_API_KEY`、`OPENAI_BASE_URL` 和 `COMPANION_LLM_MODEL` 保持现有配置。ASR 与 TTS 可单独开通，先只填写 TTS Key 即可体验文字回复转语音。

语音接口配置独立于聊天模型，地址与版本均可通过 `.env` 修改：

```dotenv
COMPANION_SPEECH_URL=wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream
COMPANION_SPEECH_MODEL=bigmodel
COMPANION_SPEECH_RESOURCE_ID=volc.seedasr.sauc.duration
COMPANION_TTS_URL=https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming
COMPANION_TTS_MODEL=doubao-seed-tts-3.0
COMPANION_TTS_LANGUAGE=zh
```

`SPEECH_URL`、`SPEECH_RESOURCE_ID` 留空时按 `SPEECH_MODE` 选用原有默认值；上方示例用于 `streaming`，`flash` 的默认地址为 `https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash`、资源为 `volc.bigasr.auc_turbo`。`SPEECH_MODEL` 对应请求的 `model_name`，识别版本和规格由资源ID选择。`TTS_URL` 是完整地址模板，音色ID会编码后替换 `{voice_id}`；`TTS_MODEL` 对应请求的 `model_id`。修改这些项后重启服务。同协议的新模型/服务地址可以只改配置；协议不同的服务仍须新增适配，不能仅将2.0模型名填入3.0接口，或将语音地址换成聊天的 `/chat/completions`。

每个角色可在资料页的「角色音色」中独立选择，私聊、群聊以及手动点播均使用该角色的选择；选择会保存到服务器数据库，更换设备仍保留。网页新建角色必须先选择音色，也可先试听再决定。统一音色面板支持点选试听、暂停、切换及取消；点击「使用」才保存。没有「跟随默认」选项，选定后不会因全局配置变化而改变。内置常用[官方3.0音色](https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1?lang=zh)：小何、团子、温柔小雅、知性女声、温柔淑女、小天、云舟、悠悠君子、阳光青年。部署者可用下方JSON列表覆盖，以限制为账号已授权的音色或添加复刻音色：

```dotenv
COMPANION_TTS_VOICES='[{"id":"multi_female_tuanzi_v3_uranus_bigtts","name":"团子"},{"id":"multi_female_wenrouxiaoya_v3_uranus_bigtts","name":"温柔小雅"}]'
```

列表中的 `name` 是用户看到的名称，`id` 是实际合成音色；`COMPANION_TTS_VOICE_ID` 指定的音色自动加入列表，`[]` 仅提供这一款具体音色。该配置只用于兼容旧API客户端和导入后的初始化；网页用户自行选择。内置音色使用官方文档公开的示例音频在线预览，不调用TTS、不占合成额度，未配置TTS Key时也能试听。自定义音色可增加 `preview_url` 字段，填写公开的HTTPS音频地址；没有示例时明确提示暂无试听，不自动付费生成。关闭面板、取消或离开页面会停止试听。示例地址失效或网络不可用时提示重试，不替换为其他音色。

换用非 `doubao-seed-tts-3.0` 模型时不会自动提供内置3.0列表，应配置匹配的初始音色与可选列表。保存音色选择不会调用付费API，也不自动开启语音回复；从列表移除的已选音色会提示用户重新选择，不会悄悄替换。音色列表不保证账号已经获得使用权限，须在供应商控制台核对。`COMPANION_TTS_INSTRUCTIONS` 是服务器共用的简短表达指令，最多160字，默认留空。

支持同一应用混用TTS-3.0和复刻ICL-2.0：现有3.0音色沿用原接口；已验证的复刻音色“金主训”走[ICL-2.0 HTTP Chunked接口](https://docs.volcengine.com/docs/doubao-voice/http-chunked-sse-unidirectional-streaming-v3?lang=zh)。不根据音色ID前缀推断版本。自定义列表中的音色可通过 `"engine":"icl2"` 选择复刻2.0，`"engine":"tts3"` 选择原3.0协议；省略时沿用已知预设或原协议。引擎配置仅服务端使用，用户仍只选择音色。

复刻接口独立配置，不需要更改原来的 `COMPANION_TTS_URL`、`COMPANION_TTS_MODEL` 或3.0音色ID：

```dotenv
# 留空复用现有TTS Key；若服务属于不同项目，填写能调用此复刻音色的Key。
COMPANION_TTS_CLONE_API_KEY=
COMPANION_TTS_CLONE_URL=https://openspeech.bytedance.com/api/v3/tts/unidirectional
COMPANION_TTS_CLONE_RESOURCE_ID=seed-icl-2.0
COMPANION_TTS_CLONE_MODEL=seed-tts-2.0-standard
```

`standard` 优先低延时，不发送表达指令；需要使用共用的 `COMPANION_TTS_INSTRUCTIONS` 时，可将复刻模型配置为 `seed-tts-2.0-expressive`。协议、资源和音色必须匹配，修改URL或模型名不能替代协议适配。每条任务仅调用选定的一种接口，失败不自动换模型或音色重试；已有音频仍按消息ID复用。调用记录保存实际选用的模型、引擎和复刻资源ID，不把Key发送至网页。复刻试听仍需配置 `preview_url`，不会因选择音色而自动付费合成样本。

同一项目可复用同一个Key，但普通语音合成2.0（`seed-tts-2.0`）和声音复刻2.0（`seed-icl-2.0`）需要对应的服务授权。若接口返回 `header.code=45000030`、`requested resource not granted`，先核对Key与音色所在项目的“声音复刻模型2.0”开通状态；只开通普通TTS2.0不能证明复刻资源可调用。确认开通后仍失败时，将实际请求资源、音色ID、响应Logid交给供应商检查资源授权。调用记录支持该网关的header错误格式，保留安全的错误码、请求ID与Logid，不记录原始错误正文。

TTS-3.0 的普通话语言码为 `zh`，美式英语为 `en`，不能直接使用 `zh-CN`。应用对旧配置 `zh-CN` / `en-US` 自动转换，其他模型保持原配置。服务返回的结构化错误码、参数位置、请求ID写入调用记录，不记录供应商原始错误正文或Key。

默认不自动合成；长按已保存的角色文字回复，选择“听语音”才创建任务，用户消息没有此选项。合成成功后显示紧凑的时长与声波气泡，点击播放／暂停；长按气泡选择“转文字”可展开原回复，再次长按可收起。录音消息同样支持长按“转文字”，直接显示发送时已保存的转写，不重复识别。原始回复和转写均持久保存，切换展示不调用付费接口。桌面端可右键或用菜单键操作。

角色资料页可开启“语音回复”，此后新回复自动合成为语音气泡，私聊和群聊共用该角色的设置。历史文字不会因开关开启而批量补做语音，不随机触发合成。生成后不自动外放，用户点击气泡播放。合成失败保留文字，长按可查看失败原因或在尝试额度内重试，不在每条消息下常驻播放按钮或错误面板。

音频持久保存在数据库同级 `media/` 中，并关联原消息 ID。同一条回复重复点击、网络重试、刷新或更换设备，均读取已生成的同一音频，不再次调用 TTS；即使关闭自动语音或移除 TTS Key，已有音频仍可播放。更改服务器默认音色只影响后续合成，历史音频保留。备份须同时保存数据库和 `media/`。彻底删除角色或删除群聊时，关联语音随聊天记录一起清理。

默认每账号每天最多合成2000个计费字符，单条最多1200个，可通过 `COMPANION_DAILY_TTS_CHARACTERS`、`COMPANION_MAX_TTS_CHARACTERS` 调整。按接口对应的官方规则估算额度：[TTS3.0](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-intro?lang=zh)汉字每字计2，字母、假名、标点、空格等每个计1；[ICL2.0](https://docs.volcengine.com/docs/doubao-voice/billing-instructions?lang=zh)每个汉字、字母、标点等计1。两种接口共用每日应用额度，实际账单以服务商为准。合成失败也占本次预扣额度，单条最多尝试三次，失败不自动反复调用；重新启动会保留未开始的队列，对中断的合成明确显示失败供手动重试。文字回复始终保留，记忆整理沿用文字，不再识别生成的音频。

升级时先在项目目录执行 `.venv/bin/python -m pip install -e .` 安装依赖，再修改 `.env`、重启服务并重新打开网页。当前数据库版本v21，迁移前生成 `.bak-before-voice-picker-*` 备份；已有开关和音频保留，未单独设置音色的旧角色固定补为团子，已有明确音色选择不覆盖。修改音色只影响尚未开始的合成任务；已开始的任务和已保存的音频不变，不会批量重新计费。真实 Key 与音色权限须在开通后联调，本地测试不调用付费服务。

## 账号与数据隔离

本页保留通用命令。含私人部署信息的 `ADMIN_COMMANDS.md` 仅保留在本地，不再跟踪 Git，新克隆仓库不包含它。

Web 始终要求独立账号登录，共享 PIN 已停用。现有 `user` 表保存登录名和 Argon2id 密码哈希，只新增 `auth_session` 一张表保存可撤销会话。登录凭据使用 HttpOnly Cookie，30 天无活动过期、最多 90 天重新登录；浏览器不保存密码或在 URL 中传凭据。普通账号只可访问自己的角色、聊天、记忆、后台任务、通知及调用记录。

服务器终端管理账号，密码由隐藏输入交互提供，不放进命令参数：

```bash
# 先确认原用户 ID，再明确绑定本人现有数据
.venv/bin/python -m companion_ever account list
.venv/bin/python -m companion_ever account create --username yourname --bind-user 原用户ID --permanent
# 好友使用独立空白用户；初始密码首次登录必须修改
.venv/bin/python -m companion_ever account create --username friendname
.venv/bin/python -m companion_ever account reset-password --username friendname
.venv/bin/python -m companion_ever account revoke-sessions --username friendname
.venv/bin/python -m companion_ever account disable --username friendname
.venv/bin/python -m companion_ever account enable --username friendname
# 查看账号当天用量；可加 --date YYYY-MM-DD
.venv/bin/python -m companion_ever account usage --username friendname
# 单独设置好友额度，0 表示不限；--reset 恢复默认额度
.venv/bin/python -m companion_ever account limits --username friendname --daily-messages 100 --concurrent-replies 1
```

登录名为 3–32 位字母、数字、点、下划线或短横线，密码为 6–128 个字符。账号管理需要已有数据库，但不启动模型或后台任务。好友首次改密后可在通讯录自行创建角色，没有额外的新用户引导流程。停用账号保留数据并拒绝访问与后续执行；重新启用不会恢复旧登录。修改或重置密码、撤销会话都会使旧登录和通知订阅失效，需要重新登录并开启通知。「我」页面提供修改密码和退出登录。

HTTPS 部署保持 `COMPANION_WEB_SECURE_COOKIE=1`；反向代理时可将 `COMPANION_WEB_ORIGIN` 设置为实际 HTTPS origin（不带路径），供来源校验使用。该参数不会自动建立 HTTPS 或反向代理。只有本机 HTTP 开发显式设 `COMPANION_WEB_SECURE_COOKIE=0`。退出登录时清理页面、该账号会话缓存与待发送缓存。数据存储于部署者服务器，聊天内容按配置发送给模型提供商；账号隔离不提供端到端加密。

「我 → 今日用量」汇总当前账号全部角色的聊天、记忆整理、摘要和群聊协调调用，包含输入/输出及缓存 token、累计模型耗时和失败次数。统计只包含已记录调用，缺失 token 显示未上报，不视为零；输入 token 已包含其中的缓存部分。消息额度直接读取数据库，不依赖日志是否启用。

调用日志的文件日期与新写入的 `started_at` 都使用 `COMPANION_TZ_OFFSET_HOURS`（默认北京时间 `+08:00`），不依赖服务器系统时区。已有 UTC 日志文件不重写，查看接口与导出会统一转换时区；例如 `2026-11-02T16:35:00+00:00` 属于北京时间 11 月 3 日 00:35，归入 `2026-11-03.jsonl`。整理、摘要由服务器独立调度，关闭网页后仍可能处理先前积累的消息与事实变化。

默认每个账号每天最多接收 200 条新用户消息或手动群续聊请求，同时最多启动 2 个有效回复任务。默认值由 `COMPANION_DAILY_MESSAGES`、`COMPANION_CONCURRENT_REPLIES` 配置，单账号可通过上述命令覆盖。自然日按 `COMPANION_TZ_OFFSET_HOURS` 重置；已接收的请求即使模型失败仍计数，重复提交及失败回复重试不重复计算，重试的实际调用仍进入用量统计。同一会话的新输入可替换旧回复；主动联系同样受回复并发约束，整理与摘要沿用各自调度。

额度不足时不保存新消息、不取消原回复，前端保留未发送文本并提供手动重试，刷新或重连不会反复提交被拒消息。下调并发额度不终止已运行任务，待执行任务在有空位后继续。

### 会话置顶与删除

消息列表将置顶会话排在前面，置顶和未置顶各自按最近聊天消息时间倒序；成员加入/移出等系统提示不提升排序。角色资料页和群设置面板提供「置顶聊天」开关，置顶项以略深背景区分。状态保存在服务器，刷新或换设备后保持。

群设置提供「删除群聊」，确认后直接永久删除，不提供恢复；接口为 `DELETE /api/groups/{cid}`。删除群消息、成员与设置、待处理任务和通知，清除原文证据引用；角色及已有笔记保留，其他私聊不受影响。删除不退还当日已用消息额度。

普通「删除角色」仍为停用，可以恢复。通讯录「已删除的角色」提供「彻底删除」，确认后在事务中删除该角色的设定、私聊、笔记、摘要、设置及关联任务；群聊历史发言、引用和其他角色的记忆保留。已消耗的当日消息额度和轻量调用日志不因删除而清零。历史日志、数据库备份不属于此次清理范围。

新建角色使用独立随机 ID，显示名不再作为身份。原有角色沿用不可变的旧标识，保持历史、通知定位和缓存兼容；彻底删除后同名新建会分配全新 ID，不继承旧聊天、群成员身份或记忆。旧任务使用原 ID 和原执行凭据，不能写入新角色。CLI 的 `--persona` 可输入有效角色的名字或内部 ID，仅在命令入口解析；后台任务和 Web 请求始终使用精确 ID。

角色内部 ID 与置顶字段在数据库版本17引入，当前程序自动升级至版本21；升级角色身份字段前生成 `.bak-before-role-identity-*` 备份，升级附件表前生成 `.bak-before-media-*` 备份。服务端数据删除完成后接口才返回成功，不增加后台删除队列，也无需等待旧模型调用结束。

## 群聊、引用与角色主动联系

会话容器与发言角色分开存储，群记录不会混入私聊历史。消息页右上角菜单提供「新建角色」「发起群聊」，通讯录也可发起群聊，每群选择 2–8 个已有角色；群气泡显示角色名区分发言者。群内输入 `@` 从底部选择成员，支持多选和「全部成员」，输入栏另有「@ 全部成员」快捷键，最多指定群内八位；只填写提及，不自动发送。角色按提及出现顺序回应并完全跳过协调模型，选中的提及作为整体删除。没有指定成员时，协调模型每轮最多调用一次，至少选择一位成员并返回有顺序的邀请名单。每位角色的全部气泡保存后才调用下一位，后者重新读取最新群历史。私聊的 `@` 是普通字符。

群设置支持添加和移出成员，群内始终保留 2–8 位 AI 角色；角色删除也遵守该下限。成员变化以居中系统提示保存在历史中，提供给聊天与整理理解上下文，不触发模型、不计未读、不推送，也不能作为事实笔记证据。新成员不读取入群前历史；重新加入保留并可召回自己在本群已有的有效笔记，不补读、补整理离群期间消息。成员版本使旧回复与整理任务永久失效，旧任务记录保留供关联与诊断。

群内「继续聊聊」按钮可手动邀请成员续聊，不伪造用户发言；正在回复时不可重复触发，每次占用一条日额度。角色可通过同次 JSON 回复中的 `handoff: {"persona_id":"成员ID","message_index":0}` 交棒，程序校验后为指定气泡补上真正的 @，并将该消息作为下一位的直接触发来源。普通正文或引用中的 @ 不触发调度。用户指定顺序优先，已在队列中的成员只合并邀请。自动协调/交棒仍最多三位成员、四次模型调用；用户显式指定更多成员时按名单逐位处理，最多八次调用，不额外扩大发言范围。无交棒就结束，群设置面板支持点击面板外关闭。

主动联系以角色为主体：角色资料中的开关允许该角色获得发言机会；群聊右上角「⋯」的开关允许主动消息发到本群，默认关闭。自动任务共用每账号每天一次的机会，先检查空闲、免打扰、未读和并发，再让角色在一次 JSON 输出中选择去处并生成正文，不调用群协调助手、不交棒。没有合适理由可静默，不会每个扫描周期反复询问模型。

首版候选为私聊和最近活跃的一个允许主动联系的群，历史最多各取12条。有群候选时只提供该群历史与群内来源摘要，私聊历史、私聊专属画像和笔记不进入这次调用；仅有私聊候选时才提供私聊上下文。模型只能选择给定目标。发送前重新核对权限、群成员状态和目标是否出现新消息；消息与通知原子保存，按最终会话更新未读和推送，失败不改发另一个会话。主动消息仍进入对应会话的正常记忆整理链路。

群记忆沿用自动整理门槛，按「会话、角色」分别推进，失败只重试该角色；笔记仍只有 episode/fact，列表通过证据显示「来自群聊」。各角色 fact 继续进入原有用户画像与关系摘要链路。群整理与群摘要只使用本群来源；普通群回复可召回该角色本群和本人私聊范围内、证据来源完整的笔记，不因此读取其他角色私聊或其他群的笔记。普通群回复的交棒仍限定在本群，主动选路调用保持前述更窄的输入范围。

交棒与回复在同一事务中保存，失败重试沿用未完成队列。当前数据库 schema 为 v16，升级与备份说明见文末。

私聊和群聊都可长按已发送气泡（电脑右键或菜单键）选择复制、引用，支持引用自己的发言。长按会高亮对应气泡并建立文字选区，复制使用当前选中文字；群内角色消息另有「@ TA」，把作者加入当前草稿，私聊及自己的消息不显示此项。引用预览最多两行，发送前可取消；发送后点击引用卡片定位原消息，再通过浮动按钮返回引用前的位置。引用原文由服务端按会话读取，不因聊天窗口截断而丢失；断线重发、失败重试保留引用与 @ 信息。

## 当前行为

- Web 界面里可以新建角色：选内置模板或自己填字段；角色资料页可以删除角色——删除只是停用，记忆和聊天记录都留着，能在「已删除的角色」里恢复。
- 「TA 的记忆」里可以直接编辑或删除笔记；编辑保留旧版本，删除退出有效记忆并保留聊天记录，fact 变更继续驱动后台摘要。
- 消息先保存，服务器独立生成；手机切后台后，返回页面可恢复正式回复。
- 「我 → 消息通知」可为当前设备开启或关闭 Web Push；普通私聊、群聊回复及主动消息均可在后台通过系统通知触达。完整气泡与待发通知一同保存，同一轮回复结束后合并为一条通知；已读、取消或用户继续发言时跳过。点击通知优先唤起运行中的页面并切换会话，未响应时再导航启动。
- 角色资料中的「主动联系」默认关闭；开启后在本地时区 10:00—22:00、距最近用户输入至少四小时且上一条主动消息已读时才考虑联系，每个用户每天最多安排一次。模型可以选择不联系。
- 主动提示词复用人设、行为规则、有限真实历史和两个成功摘要，专用说明在 `prompts/conversations/proactive.txt`；首版不从历史抽词检索，不伪造用户输入。正常聊天提示词不加入主动专用章节。
- 回复优先按 `<message_break>` 分气泡；没有分隔符时，纯文本空行兼容拆分，单换行与 Markdown 代码、列表、表格保留排版，最多三泡。
- 账号密码通过校验后建立服务器会话，再次打开保持登录；HTTP 与 WebSocket 按登录用户校验资源归属，写操作校验 CSRF，登录失败限流。
- 页面为脚本和样式附加内容版本号，部署后刷新即可获取新版本；访问凭据失效时返回登录页，清理当前账号页面与消息缓存。
- 记忆自动整理：积累 12 条用户新消息，或空闲 10 分钟且至少 3 条；少量积压最长约 24 小时兜底。
- 整理链路由 LangGraph 编排，模型可只读检索旧笔记及其证据/关系，再统一校验和原子写入。
- 摘要同样由 LangGraph 编排复用、清空、生成及有限纠错；两条后台链路共享原有任务与事务机制。
- 模型调用按日记录基本信息、实际 token、缓存计数与耗时；群聊协调也计入账号用量，不保存提示词、原始回复或节点产物。
- 用户画像和关系概况从 fact 操作独立演化：首次自动生成，后续累计 8 条实质变化或等待 6 小时；涉及摘要引用的纠正优先，纯证据/元数据变化免模型处理。
- 摘要更新期间或失败时，聊天沿用上次成功版本；近期用户的明确纠正优先，新摘要成功后整体替换。
- 用户画像与关系概况只用于聊天上下文，普通页面不再展示内部摘要或“待核实”结论；后台任务状态保留在调试入口。
- 正常页面隐藏维护按钮；网址添加 `?debug` 可手动触发及查看任务诊断。
- `?debug` 下「我 → 模型调用记录」可查看、筛选和下载轻量记录；顶部 token 与累计调用耗时跟随当前筛选变化。
- `kind=episode/fact` 是唯一记忆分类；`reality` 独立表示用户自述、共同想象或尚未核实。
- 固定笔记、分类 `type` 和 `persona_runtime` 设计已移除；笔记按相关性检索，已有证据、版本与关系继续保留。

旧笔记迁移时的 `reality` 保留为 `uncertain`，摘要可能因此显示“待核实”。这不表示任务尚未完成，也不会通过自动迁移猜测旧内容的现实情境。

## 当前记忆上下文与检索边界

| 内容 | 用途 |
|---|---|
| 近期聊天原文 | 承接当前话题与短期上下文，默认最多 50 条消息 |
| 跨会话实时原文 | 补充同角色在其他会话中、成功整理进度之后尚未沉淀的消息 |
| `episode` / `fact` | 保存经历与事实，关联来源证据、版本及笔记关系 |
| 用户画像与关系概况 | 从 fact 操作独立演化，成功版本持续用于聊天上下文 |

当前检索使用 FTS5、中文短词 LIKE 和有限 `note_link` 扩展，没有向量索引或语义重排。无笔记或无相关结果时，聊天仍使用人设、近期原文及可用摘要。第二层可以复用、补充已有笔记，也可以判定本批无需新增记忆；笔记整理不等于机械切分聊天记录。

触发任务不代表笔记已经生成：只有成功提交才推进整理进度，跨会话原文以成功进度为界。原文条数预算复用 `COMPANION_MEMORY_TRIGGER_MESSAGES`，最多 `min(40, 2 × 触发条数)` 条、正文共 4000 字符。`COMPANION_HISTORY_MAX` 控制模型近期历史长度，单位是消息条数，不是对话轮数；兼容项 `COMPANION_RECENT_MESSAGE_LIMIT` 不控制当前聊天历史长度。

私聊时间间隔只描述本私聊的记录，不据此判断用户失联、旧话题结束或初次认识。若角色随后确实在群内回应过，私聊提示词补充最近群内回应的群名和时间；这个时间信号不依赖记忆整理进度，不额外注入群正文，也不把其他角色发言、成员变更或未获回应的主动消息算作该角色的新交流。历史与记忆仍按原有成员边界读取。

已讨论的下一步是为 note 增加 Embedding 和 Rerank，尚未实现，本次更新不改变检索行为，模板不包含尚未生效的向量 API 参数。聊天原文继续保留为证据，不因后续检索升级而删除。

## 手机本地缓存

会话点击后立即进入，先展示手机本地已有消息，后台同步服务器最新记录；角色资料页先显示已有资料，后台更新字段。历史恢复不重播整屏气泡动画，新消息保留入场动画。同步失败保留内容并提供重试，群资料和消息并行读取。

键盘打开时向上滑动聊天会收起键盘并暂停自动贴底，保留用户阅读位置。`@` 选择器先收起键盘，再显示成员列表，不自动聚焦搜索；选择或取消后恢复输入焦点。切换期间聊天页保留原视口尺寸，成员面板独立适配可见区域，避免两者同时反复改高度。

浏览器 IndexedDB 保存最近 32 个会话的基本资料和每个最多 50 条完整消息，缓存条目 7 天未更新后过期，总量上限约 8 MiB；运行中同时使用内存缓存。私聊、群聊与账号分别隔离，退出登录时清理该账号缓存，删除角色时清理对应会话。存储不可用时退回内存，不影响正常联网聊天。记忆列表仍按需请求，未完成回复与登录凭据不进入消息缓存。界面缓存窗口与模型输入的 `COMPANION_HISTORY_MAX` 是独立限制。

首次启动仍需联网验证登录，首次打开未缓存的会话也需要读取服务器。缓存属于可淘汰的副本，不代替云端数据库备份；不同网站地址、浏览器或主屏幕应用可能使用各自的存储空间。

## 手机通知与主动联系

更新依赖后，在服务器 `.env` 设置 `COMPANION_PUSH_SUBJECT`，值为实际 HTTPS 网站地址或 `mailto:实际联系邮箱`；留空时服务器通知不开启。重启应用后，iPhone 从主屏幕打开同行，在每台设备的「我」中打开消息通知开关并允许系统权限，再通过下面的命令触发主动消息验证通知。网页已移除测试通知按钮。推送服务接受请求不等于手机已经显示，需实际验证后台、锁屏与点击跳转。打开会话仍需能访问部署的 HTTPS 入口。

推送密钥首次启用时自动生成，和设备订阅、通知队列一起存入现有私有数据库；备份数据库即可一并保留。通知失败只重试通知，不重新生成聊天。

服务器可单独触发主动联系测试，网页关闭后仍由运行中的服务执行：

```bash
# 在项目目录运行，检查命令不调用模型
.venv/bin/python -m companion_ever proactive groups --user alice
.venv/bin/python -m companion_ever proactive check --user alice --persona "角色ID"
# 测试会调用模型、写入聊天并尝试通知
.venv/bin/python -m companion_ever proactive trigger --user alice --persona "角色ID" --test --delay 15
# 用上面返回的任务 ID 查询结果：
.venv/bin/python -m companion_ever proactive status --task "任务ID"
```

`--persona` 必须指定获得机会的角色，模型执行时选择私聊或允许的群；加 `--conversation-id 群ID` 可将本次机会限定到该群。`--test` 跳过角色自动开关、免打扰和每日限制，并要求生成消息；限定群的测试也可绕过该群开关，角色权限、成员身份、待处理任务和用户插话检查仍生效。该角色需在私聊或允许的群里与用户有过互动。`--delay` 为 0—3600 秒，实际开始时间还受约15秒的扫描间隔影响。可加 `--request-id` 防止重复提交，相同 ID 返回原任务。`check`、`groups`、`status` 不触发模型；`trigger` 保存任务，由运行中的服务执行。`proactive status` 在完成后显示实际 destination，模型调用列表仍归聊天层，标为「主动聊天」。

## 代码阅读与本地开发资料

| 目录 | 内容 |
|---|---|
| [accounts](src/companion_ever/accounts/) | 登录会话、账号权限、用量与额度 |
| [characters](src/companion_ever/characters/) | 角色定义、模板与访问权限 |
| [conversations](src/companion_ever/conversations/) | 私聊、群聊、提示词上下文、生成任务与主动联系 |
| [memory](src/companion_ever/memory/) | 笔记、证据、关系、检索、整理、摘要及业务触发规则 |
| [notifications](src/companion_ever/notifications/) | 设备订阅、通知待发记录和发送 |
| [prompts](src/companion_ever/prompts/) | 聊天、群协调、主动联系、整理与摘要的提示词协议 |
| [entrypoints](src/companion_ever/entrypoints/) | Web/PWA 与 CLI 请求适配 |
| [runtime](src/companion_ever/runtime/) / [bootstrap](src/companion_ever/bootstrap/) | 后台运行、调度与应用装配 |
| [infrastructure](src/companion_ever/infrastructure/) | SQLite、模型客户端、轻量日志与推送传输 |

按项目约定，`docs/`、`tests/`、`tools/`、私人管理手册与部署交接文档只保留在本地，不跟踪 Git；新克隆的仓库不包含这些文件。本地架构说明、记忆规则和评测工具可继续用于开发，公开 README 不依赖它们才能说明启动方式。

## 提示词维护

`src/companion_ever/prompts/` 按用途分三层目录，调用方显式加载，不自动继承公共规则：

| 目录 | 内容 |
| --- | --- |
| `conversations/` | `private.txt` 私聊、`group.txt` 群角色、`coordination.txt` 群协调、`proactive.txt` 主动触达 |
| `memory/` | `extraction.txt` 笔记整理、`summary.txt` 画像与关系摘要 |
| `fragments/` | 外部实时上下文、群整理视角、整理证据纠错、摘要引用纠错；按场景追加 |

模板只描述角色、来源和输出契约；结构化链路的 JSON Schema 附在 system。角色人设属于聊天 system，笔记、摘要、时间、引用和外部原文放在 user 资料消息，不升级为行为命令；成员事件属于背景，不能作为事实证据。空资料字段不注入，纠错反馈仅在校验失败时追加。

| 调用 | system | user 与历史消息 |
| --- | --- | --- |
| 私聊 | 角色设定、自主性、资料解释、气泡格式 | 第一条 user 为 `type=application_context` 的应用资料，其后是真实历史，最后一条 user 原样保留本轮发言，不在 system 重复 |
| 群聊角色 | 当前角色设定、触发类型解释、接话与交棒契约 | JSON 提供时间、触发、顺序、引用、群历史、记忆、摘要及协调建议；其他角色发言保留发送者，不伪装为本角色的原生 assistant 历史 |
| 主动触达 | 角色设定、开口边界与输出格式 | 当前时间、测试标记、候选会话及其历史、可用摘要 |
| 记忆整理 | 整理职责、证据/工具/覆盖规则与 Schema | 本批原文、候选笔记、成员事件；工具轮次追加模型请求和 user 结果资料 |
| 摘要演化 | 摘要职责、有效来源/引用规则与 Schema | 旧摘要、fact 操作、当前有效事实、失效来源和字段条数限制 |
| 群协调 | 调度职责、选择规则与 JSON 格式 | 触发、剩余名额、可选成员、人设卡、关系资料和群历史；协调者不采用成员人设 |

应用资料使用普通 user 消息并由 system 明确其用途，不新增 `context` 消息角色、不伪造工具调用。角色身份、表达和意愿不因背诵、编程等用户任务自动变成通用助手；资料提供事实依据，不替代人设，也不让角色故意错答。只移动参考资料不会减少它们的输入 token，实际角色表现仍需用真实模型验证。

修改措辞时检查实际组装结果：本轮触发和身份是否明确、可选章节是否正确省略、来源与引用约束是否保留。工程回归使用假模型，不能替代真实模型的质量对比；字符数用于观察模板体积，实际 token 与成本以调用记录为准。安装包包含全部子目录模板。

## 验证与备份

更新已有 Linux 部署时，在项目目录先备份，再更新代码和依赖，最后按已有部署方式重启应用进程：

```bash
.venv/bin/python -m companion_ever maintain backup
git pull --ff-only
.venv/bin/python -m pip install -e .
```

依赖安装成功后再重启服务。按 `tongxing.service` 部署的服务器可执行：

```bash
systemctl restart tongxing
curl --retry 10 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:8000/api/health
systemctl is-active tongxing
```

健康检查应返回 JSON，服务状态应为 `active`。图片消息新增了 Pillow 依赖（导入名为 `PIL`），更新代码后须执行上述依赖安装步骤。如果应用因 `ModuleNotFoundError: No module named 'PIL'` 启动失败并导致 nginx 返回502，在项目目录重新执行 `.venv/bin/python -m pip install -e .`，安装成功后重启即可；启动报错可用 `journalctl -u tongxing -n 70 --no-pager` 查看。

保留服务器原有 `.env` 与数据库，按模板检查新增配置，不用示例配置覆盖私人配置。当前 schema v21，启动时执行需要的迁移；升级路径在改动数据库前创建一致性备份，旧代码不应直接打开更高版本数据库。

`maintain backup` 使用 SQLite 备份接口，将已提交的 WAL 内容一起保存，并检查完整性与外键；输出位于原数据库旁的 `.bak-...` 文件。服务运行时不要删除 `.db-wal`、`.db-shm`，也不要仅复制主 `.db` 作为完整备份。

Windows 本地维护与验证：

```powershell
.\.venv\Scripts\python.exe -m companion_ever maintain backup
# 以下脚本仅在保留了本地开发工具的工作区可用
.\.venv\Scripts\python.exe tools/check.py
Get-Content memory/calls/*.jsonl -Tail 10
```

测试使用临时数据库和假模型；前端脚本回归需要 Node.js，浏览器验收另需本地浏览器与 Playwright。常规验证不调用收费 API。`memory/` 保存私人数据库、备份、轻量调用记录和评测产物，`.env` 保存私有配置。旧 trace 的生成与查看逻辑已删除，已有历史文件保留，新记录位于数据库同级 `calls/`。严格提示词诊断仅在 `COMPANION_INVARIANT_STRICT=1` 时启用，字符预算检查不会自动裁剪输入。
