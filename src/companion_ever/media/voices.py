"""Named presets; deployments may replace this catalogue with authorized voices."""

TUANZI_VOICE = 'multi_female_tuanzi_v3_uranus_bigtts'

DEFAULT_VOICES = (
    ('multi_female_xiaohe_taiwan_v3_uranus_bigtts', '小何'),
    ('multi_female_tuanzi_v3_uranus_bigtts', '团子'),
    ('multi_female_wenrouxiaoya_v3_uranus_bigtts', '温柔小雅'),
    ('multi_female_zhixingnv_v3_uranus_bigtts', '知性女声'),
    ('multi_female_wenroushunv_v3_uranus_bigtts', '温柔淑女'),
    ('multi_male_taocheng_v3_uranus_bigtts', '小天'),
    ('multi_male_m191_v3_uranus_bigtts', '云舟'),
    ('multi_male_youyoujunzi_v3_uranus_bigtts', '悠悠君子'),
    ('multi_male_yangguangqingnian_v3_uranus_bigtts', '阳光青年'),
    ('S_XpTEwhGm2', '金主训'),
)

# Public samples linked by the official TTS3 voice catalogue; no synthesis call.
SAMPLE_FILES = {
    'multi_female_xiaohe_taiwan_v3_uranus_bigtts':'6092144ee11ad988d864d5bb4da0ba0a.mp3',
    'multi_female_tuanzi_v3_uranus_bigtts':'4bedf8ea04e52978d56b00d358f397ca.wav',
    'multi_female_wenrouxiaoya_v3_uranus_bigtts':'82c2782b2bf6b13700dac469f9c27e00.mp3',
    'multi_female_zhixingnv_v3_uranus_bigtts':'11dec51cfb1a88f6eb9188742d7f36c3.mp3',
    'multi_female_wenroushunv_v3_uranus_bigtts':'2cc58593ed9eaffcf7a44bd95bc344e5.mp3',
    'multi_male_taocheng_v3_uranus_bigtts':'4b5db3c199e94e5eaa70e32e882243ff.wav',
    'multi_male_m191_v3_uranus_bigtts':'0f913f682e40df02f45e4a00d1a2d5cb.wav',
    'multi_male_youyoujunzi_v3_uranus_bigtts':'2f5df3b5f1f2262dee2244d5553a4fa2.mp3',
    'multi_male_yangguangqingnian_v3_uranus_bigtts':'cdf55bd5cc6a40816bafd9f2983871e3.mp3',
}
PRESETS = {key: dict(id=key, name=name,
    preview_url='https://portal.volccdn.com/obj/volcfe/cloud-universal-doc/upload_'+SAMPLE_FILES[key] if key in SAMPLE_FILES else '')
    for key,name in DEFAULT_VOICES}
# This specific voice was verified with ICL2; prefixes alone do not identify a model.
PRESET_ENGINES = {'S_XpTEwhGm2':'icl2'}


def voice_engine(config, voice_id):
    for item in config.tts_voices or []:
        if item['id']==voice_id and 'engine' in item:return item['engine']
    if config.tts_model=='doubao-seed-tts-3.0':return PRESET_ENGINES.get(voice_id,'tts3')
    return 'tts3'


def catalogue(config):
    voices = config.tts_voices
    if voices is None:
        voices = list(PRESETS.values()) if config.tts_model == 'doubao-seed-tts-3.0' else []
    result = [dict(id=item['id'], name=item['name'], preview_url=item.get('preview_url',
        PRESETS.get(item['id'],{}).get('preview_url','') if config.tts_model=='doubao-seed-tts-3.0' else '')) for item in voices]
    if config.tts_voice_id and not any(item['id'] == config.tts_voice_id for item in result):
        preset=PRESETS.get(config.tts_voice_id,{}) if config.tts_model=='doubao-seed-tts-3.0' else {}
        result.insert(0,dict(id=config.tts_voice_id,name=preset.get('name','自定义音色'),preview_url=preset.get('preview_url','')))
    return result
