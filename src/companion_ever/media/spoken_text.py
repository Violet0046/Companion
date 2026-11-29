"""Conservative, local removal of common parenthesized stage directions for TTS."""
import re


_DIRECTION = re.compile(
    r'微笑|轻笑|浅笑|苦笑|笑了|笑着|笑眯|抿嘴|抿唇|嘴角|眨(?:了|着|眨)?眼|'
    r'点(?:了点|点)?头|摇(?:了摇|摇)?头|低(?:下)?头|抬(?:起)?头|歪(?:了歪)?头|'
    r'看(?:着|向|了你)|望(?:着|向)|视线|目光|眼神|神情|脸红|脸颊|耳尖|'
    r'抬眼|垂眸|皱眉|勾唇|眼角|手指|捏(?:着|住|了|出)|开口|顿了顿|轻咳|清嗓|嗓音|'
    r'一愣|怔(?:住|了)|愣(?:住|了)|心想|暗想|心里(?:想|一)|内心|'
    r'伸(?:出)?手|抬手|牵(?:着|起|住).*手|握(?:着|住).*手|揉(?:了揉|揉)?(?:眼|头)|'
    r'抱(?:住|紧|着)|搂(?:住|着)|靠(?:近|过来|在)|凑(?:近|过来)|摸(?:了摸|摸)|'
    r'坐下|站起|起身|转身|走(?:到|向|过来)|叹(?:了口|口)?气|深吸|沉默|停顿|'
    r'压低.*声音|放(?:轻|低).*声音|声音(?:很|有些|低|轻|柔)|语气|尾音|'
    r'\b(?:smiles?|laughs?|sighs?|nods?|whispers?|blushes?|hugs?|chuckles?)\b', re.I)
_TONE = re.compile(r'(?:有些|有点|很|轻轻地)?(?:小声|轻声|低声|温柔|害羞|委屈|犹豫|无奈|认真|开心|兴奋)')
_EXPLANATION = re.compile(r'^(?:注[：:]|备注|说明[：:]|例如|比如|也就是|简称|全称|拼音)|不是|如果|假如|可能是|意味着')


def _is_direction(text):
    return not _EXPLANATION.search(text) and bool(_DIRECTION.search(text) or _TONE.fullmatch(text.strip('。.!！ ')))


def spoken_text(text, _depth=0):
    """Leave canonical text untouched; ordinary parenthetical information is retained.

    This is a heuristic for common narration, not semantic classification. Balanced
    ASCII/fullwidth parentheses may nest. Malformed outer spans remain verbatim.
    """
    if _depth>=24:return text.strip()
    spans=[];stack=[]
    for index,char in enumerate(text):
        if char in '(（':stack.append((index,char))
        elif char in ')）' and stack:
            start,opening=stack[-1]
            if (opening,char) not in (('(',')'),('（','）')):
                stack.clear();continue
            stack.pop()
            if not stack:spans.append((start,index+1))
    result=[];offset=0
    for start,end in spans:
        result.append(text[offset:start]);inner=text[start+1:end-1]
        if not _is_direction(inner):result.append(text[start]+spoken_text(inner,_depth+1)+text[end-1])
        offset=end
    result.append(text[offset:])
    return re.sub(r'[ \t]{2,}',' ',''.join(result)).strip()
