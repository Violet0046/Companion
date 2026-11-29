"""Named presets; deployments may replace this catalogue with authorized voices."""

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
)


def catalogue(config):
    voices = config.tts_voices
    if voices is None:
        voices = [dict(id=key, name=name) for key, name in DEFAULT_VOICES] if config.tts_model == 'doubao-seed-tts-3.0' else []
    result = [dict(id=item['id'], name=item['name']) for item in voices]
    if config.tts_voice_id and not any(item['id'] == config.tts_voice_id for item in result):
        result.insert(0, dict(id=config.tts_voice_id, name='默认音色'))
    return result
