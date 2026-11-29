"""Duration of MPEG Layer III frames without decoding or extra system packages."""


def mp3_duration(data):
    offset=0
    if data[:3]==b'ID3' and len(data)>=10:
        offset=10+sum((byte&127)<<(7*(3-i)) for i,byte in enumerate(data[6:10]))
        if data[3]==4 and data[5]&16:offset+=10
    duration=0;frames=0;search_end=min(len(data),offset+65536)
    while offset+4<=len(data):
        head=int.from_bytes(data[offset:offset+4],'big')
        version=(head>>19)&3;layer=(head>>17)&3;index=(head>>12)&15;rate_index=(head>>10)&3
        if head>>21!=2047 or version==1 or layer!=1 or index in (0,15) or rate_index==3:
            if frames or offset>=search_end:break
            offset+=1;continue
        rates=(44100,48000,32000)
        rate=rates[rate_index]//(1 if version==3 else 2 if version==2 else 4)
        bitrates=(0,32,40,48,56,64,80,96,112,128,160,192,224,256,320) if version==3 else (0,8,16,24,32,40,48,56,64,80,96,112,128,144,160)
        size=(144000 if version==3 else 72000)*bitrates[index]//rate+((head>>9)&1)
        if offset+size>len(data):break
        duration+=(1152 if version==3 else 576)/rate;frames+=1;offset+=size
    return duration if frames else None
