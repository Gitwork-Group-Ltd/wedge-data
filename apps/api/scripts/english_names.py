"""English names for clubs whose own name is in Japanese or Korean, with something of the club's own to back each one up.

  python3 english_names.py out.json upload.json [upload.json ...]

岡崎カントリー倶楽部 reads as "okazaki", and the club's website is okazakicc.co.jp, so it's Okazaki Country Club.
Readings are often wrong (稲口 could be "inekuchi" or "inaguchi"), so a name is only kept when the club's web address
spells it the same way. No website, or one that doesn't agree, means no English name. Needs: pip install pykakasi
"""
import json, re, sys, unicodedata
from urllib.parse import urlparse

KINDS = [("カントリー&ゴルフ", "Country and Golf Club"), ("ゴルフアンドカントリー", "Golf and Country Club"), ("ゴルフ&カントリー", "Golf and Country Club"), ("カントリー", "Country Club"), ("カンツリー", "Country Club"), ("컨트리", "Country Club"), ("CC", "Country Club"),
         ("ゴルフ倶楽部", "Golf Club"), ("ゴルフクラブ", "Golf Club"), ("골프클럽", "Golf Club"), ("골프장", "Golf Course"), ("골프", "Golf Club"), ("GC", "Golf Club"), ("ゴルフリンクス", "Golf Links"), ("ゴルフリゾート", "Golf Resort"), ("リゾート", "Resort"), ("ゴルフ場", "Golf Course"), ("ゴルフコース", "Golf Course"), ("ゴルフ", "Golf")]
JUNK = re.compile(r"ゴルフ&?カントリー|カントリー&ゴルフ|ゴルフアンドカントリー|カントリー|カンツリー|ゴルフ場|ゴルフリンクス|ゴルフ|倶楽部|クラブハウス|クラブ|リンクス|コース|リゾート|컨트리클럽|컨트리|골프클럽|골프장|골프|클럽|CC|GC|&|＆|・|[\s\-‐ー－()（）]+(?=$)")
# Words borrowed from English, which a reading would spell "roiyaru".
LOAN = dict(p.split("=") for p in """ロイヤル=Royal|グリーン=Green|バレー=Valley|ヴァレー=Valley|バレイ=Valley|ヒルズ=Hills|ヒル=Hill|レイク=Lake|レイクス=Lakes|レークサイド=Lakeside|レイクサイド=Lakeside|サイド=Side|ウッド=Wood|ウッズ=Woods|パーク=Park|ビュー=View|サン=Sun|サニー=Sunny|フォレスト=Forest|オーシャン=Ocean|シーサイド=Seaside|マウンテン=Mountain|セントラル=Central|ニュー=New|ノース=North|サウス=South|イースト=East|イーストウッド=Eastwood|ウエスト=West|ウェスト=West|ゴールド=Gold|ゴールデン=Golden|シルバー=Silver|ダイヤモンド=Diamond|クラシック=Classic|キング=King|キングス=Kings|クイーン=Queen|プリンス=Prince|スプリング=Spring|スプリングス=Springs|リバー=River|ハイランド=Highland|ガーデン=Garden|フィールド=Field|フィールズ=Fields|オーク=Oak|オークス=Oaks|パイン=Pine|チェリー=Cherry|ローズ=Rose|レインボー=Rainbow|スター=Star|ムーン=Moon|イーグル=Eagle|ホワイト=White|ブルー=Blue|レッド=Red|ブラック=Black|ジャパン=Japan|インターナショナル=International|チャンピオン=Champion|センチュリー=Century|グランド=Grand|グランデ=Grande|ザ=The|プレジデント=President|ライオンズ=Lions|クラウン=Crown|スカイ=Sky|ベイ=Bay|ビーチ=Beach|アイランド=Island|ストーン=Stone|ロック=Rock|タイガー=Tiger|ドラゴン=Dragon|フェニックス=Phoenix|メイプル=Maple|ウィンド=Wind|クリーク=Creek|ポイント=Point|キャッスル=Castle|ナショナル=National|オリンピック=Olympic|ユニバーサル=Universal|パシフィック=Pacific|アジア=Asia|ワールド=World|パブリック=Public""".split("|"))
HANGUL = ("g kk n d tt r m b pp s ss  j jj ch k t p h".split(" "), "a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i".split(" "), " k k k n n n t l k m l l l p l m p p t t ng t t k t p t".split(" "))

plain = lambda s: re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", s).lower())
# Long vowels are written ohta, oota or ota, and si, tu and hu are older spellings of shi, tsu and fu.
def same_sound(s):
    s = plain(s)
    for a, b in (("shi", "si"), ("chi", "ti"), ("tsu", "tu"), ("fu", "hu"), ("ji", "zi"), ("sh", "sy"), ("ch", "ty"), ("j", "zy"), ("mb", "nb"), ("mp", "np"), ("mm", "nm"), ("oh", "o"), ("ou", "o"), ("oo", "o"), ("uu", "u"), ("ii", "i"), ("aa", "a")): s = s.replace(a, b)
    return s

def korean(word):
    out = ""
    for ch in word:
        n = ord(ch) - 0xAC00
        out += HANGUL[0][n // 588] + HANGUL[1][n % 588 // 28] + HANGUL[2][n % 28] if 0 <= n < 11172 else ch
    return out

def reading(core, kks):
    words = []
    for part in re.findall(r"[ァ-ヴー]+|[가-힣]+|[A-Za-z]+|[^ァ-ヴーA-Za-z가-힣]+", core):
        if re.match(r"[ァ-ヴー]", part):
            rest = part
            while rest:
                hit = next((k for k in sorted(LOAN, key=len, reverse=True) if rest.startswith(k)), None)
                if not hit: break
                words.append((LOAN[hit], True)); rest = rest[len(hit):]
            if rest: words.append(("".join(x["hepburn"] for x in kks.convert(rest)), False))
        elif re.match(r"[가-힣]", part): words.append((korean(part), False))
        elif re.match(r"[A-Za-z]", part): words.append((part, True))
        else:
            # 福井国際 is two words, Fukui Kokusai. One character on its own belongs to its neighbour: Shinchiba, Otagawa.
            bits, short = [], False
            for x in kks.convert(part):
                one = len(x["orig"]) == 1
                if bits and (one or short): bits[-1] += x["hepburn"]
                else: bits.append(x["hepburn"])
                short = one and len(bits) == 1 and bits[0] == x["hepburn"]
            words += [(b, False) for b in bits]
    return [(w, l) for w, l in words if plain(w)]

def own_spelling(words, address):
    """The same words as the address spells them: Tokai, not Toukai. None when it doesn't have them in that order."""
    for start in range(len(address)):
        at, spelt = start, []
        for word, loan in words:
            want = same_sound(word)
            end = next((e for e in range(at + 1, min(len(address), at + len(word) + 5) + 1) if same_sound(address[at:e]) == want), None)
            if end is None: break
            spelt.append(word if loan else address[at:end].capitalize()); at = end
        else: return start, spelt
    return None

def addresses(site):
    """The parts of a web address a club chooses for itself: its own domain, or its page on an operator's site."""
    try: u = urlparse(site or "")
    except ValueError: return []
    host = re.sub(r"\.(co|or|ne|go|gr|ac|com|net|org|jp|kr|info|biz|cc|golf)(?=\.|$)", "", re.sub(r"^www\.", "", u.hostname or ""))
    return [a for a in map(plain, [host, *host.split("."), *re.split(r"[/~]", u.path)]) if len(a) > 3]

def english(name, site, kks):
    """The name in English, or None when the club's web address doesn't back it up."""
    if not name or re.search(r"[A-Za-z]{3}", name) or not re.search(r"[぀-ヿ一-鿿가-힣]", name): return None
    name = unicodedata.normalize("NFKC", name).split("(")[0].strip()
    kind = next((v for k, v in KINDS if k in name), None)
    core = JUNK.sub(" ", name).strip()
    if not kind or not core or len(core.split()) > 2: return None
    words = reading(core.replace(" ", ""), kks)
    size = len(same_sound("".join(w for w, _ in words)))
    for address in addresses(site):
        hit = own_spelling(words, address)
        # A short reading inside a long address could be chance, unless the address starts with it.
        if hit and size >= 4 and (size >= 5 or hit[0] == 0): return f"{' '.join(hit[1])} {kind}"
    return None

if __name__ == "__main__":
    import pykakasi
    kks, out, seen = pykakasi.kakasi(), {}, 0
    for path in sys.argv[2:]:
        for group in json.load(open(path)).get("venues") or []:
            for r in group["rows"]:
                v = r["values"]
                if not re.search(r"[A-Za-z]{3}", v["name"]) and v["country_code"] in ("JP", "KR"):
                    seen += 1
                    en = english(v["name"], v.get("website"), kks)
                    if en: out[f'{r["id"]["system"]}:{r["id"]["value"]}'] = [v["name"], en, v["website"]]
    json.dump(out, open(sys.argv[1], "w"), ensure_ascii=False)
    print(f"{len(out)} of {seen} names have an English one the club's own address agrees with")
