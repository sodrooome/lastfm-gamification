"""Guess an artist's country from Last.fm tags (Last.fm has no country field)."""

# ISO code: (name, latitude, longitude, tags that name the country)
COUNTRIES = {
    "US": ("United States", 39, -98, "american usa united-states us"),
    "GB": (
        "United Kingdom",
        54,
        -2,
        "british uk united-kingdom english england scottish scotland welsh wales",
    ),
    "CA": ("Canada", 56, -106, "canadian canada quebec"),
    "MX": ("Mexico", 23, -102, "mexican mexico"),
    "PR": ("Puerto Rico", 18, -66, "puerto-rican puerto-rico"),
    "CU": ("Cuba", 21, -78, "cuban cuba"),
    "JM": ("Jamaica", 18, -77, "jamaican jamaica"),
    "BB": ("Barbados", 13, -59, "barbados barbadian"),
    "CO": ("Colombia", 4, -73, "colombian colombia"),
    "VE": ("Venezuela", 7, -66, "venezuelan venezuela"),
    "BR": ("Brazil", -10, -52, "brazilian brazil brasil brasileiro"),
    "AR": ("Argentina", -35, -65, "argentinian argentina argentine"),
    "CL": ("Chile", -33, -71, "chilean chile"),
    "PE": ("Peru", -10, -76, "peruvian peru"),
    "UY": ("Uruguay", -33, -56, "uruguayan uruguay"),
    "IE": ("Ireland", 53, -8, "irish ireland"),
    "FR": ("France", 46, 2, "french france"),
    "BE": ("Belgium", 51, 4, "belgian belgium"),
    "NL": ("Netherlands", 52, 5, "dutch netherlands"),
    "DE": ("Germany", 51, 10, "german germany deutsch"),
    "AT": ("Austria", 47, 14, "austrian austria"),
    "CH": ("Switzerland", 47, 8, "swiss switzerland"),
    "ES": ("Spain", 40, -4, "spain spanish-artist catalan"),
    "PT": ("Portugal", 39, -8, "portuguese portugal"),
    "IT": ("Italy", 42, 12, "italian italy"),
    "SE": ("Sweden", 62, 15, "swedish sweden"),
    "NO": ("Norway", 61, 9, "norwegian norway"),
    "DK": ("Denmark", 56, 10, "danish denmark"),
    "FI": ("Finland", 64, 26, "finnish finland"),
    "IS": ("Iceland", 65, -18, "icelandic iceland"),
    "PL": ("Poland", 52, 19, "polish poland"),
    "CZ": ("Czechia", 50, 15, "czech czech-republic"),
    "HU": ("Hungary", 47, 19, "hungarian hungary"),
    "RO": ("Romania", 46, 25, "romanian romania"),
    "RS": ("Serbia", 44, 21, "serbian serbia"),
    "HR": ("Croatia", 45, 16, "croatian croatia"),
    "GR": ("Greece", 39, 22, "greek greece"),
    "TR": ("Turkey", 39, 35, "turkish turkey"),
    "UA": ("Ukraine", 49, 32, "ukrainian ukraine"),
    "BY": ("Belarus", 53, 28, "belarusian belarus"),
    "RU": ("Russia", 56, 38, "russian russia"),
    "LT": ("Lithuania", 55, 24, "lithuanian lithuania"),
    "LV": ("Latvia", 57, 25, "latvian latvia"),
    "EE": ("Estonia", 59, 25, "estonian estonia"),
    "IL": ("Israel", 31, 35, "israeli israel"),
    "LB": ("Lebanon", 34, 36, "lebanese lebanon"),
    "IR": ("Iran", 32, 53, "iranian iran persian"),
    "EG": ("Egypt", 27, 30, "egyptian egypt"),
    "MA": ("Morocco", 32, -6, "moroccan morocco"),
    "ML": ("Mali", 17, -4, "malian mali"),
    "SN": ("Senegal", 14, -14, "senegalese senegal"),
    "GH": ("Ghana", 8, -1, "ghanaian ghana"),
    "NG": ("Nigeria", 9, 8, "nigerian nigeria"),
    "ZA": ("South Africa", -30, 25, "south-african south-africa"),
    "IN": ("India", 22, 79, "indian india hindi tamil"),
    "PK": ("Pakistan", 30, 70, "pakistani pakistan"),
    "CN": ("China", 35, 104, "chinese china"),
    "HK": ("Hong Kong", 22, 114, "hong-kong"),
    "TW": ("Taiwan", 24, 121, "taiwanese taiwan"),
    "KR": ("South Korea", 36, 128, "korean south-korea korea south-korean"),
    "JP": ("Japan", 36, 138, "japanese japan"),
    "TH": ("Thailand", 15, 101, "thai thailand"),
    "VN": ("Vietnam", 16, 108, "vietnamese vietnam"),
    "PH": ("Philippines", 13, 122, "filipino philippines pinoy opm"),
    "MY": ("Malaysia", 4, 102, "malaysian malaysia"),
    "SG": ("Singapore", 1, 104, "singaporean singapore"),
    "ID": ("Indonesia", -5, 118, "indonesian indonesia"),
    "AU": ("Australia", -25, 134, "australian australia aussie"),
    "NZ": ("New Zealand", -41, 174, "new-zealand"),
}

# Cities and scenes only count when no tag names a country outright.
SCENES = {
    "US": "california los-angeles new-york nyc brooklyn seattle chicago detroit "
    "atlanta texas compton west-coast east-coast nashville memphis",
    "GB": "london manchester liverpool britpop uk-garage uk-drill",
    "JP": "j-pop jpop j-rock jrock city-pop visual-kei j-core",
    "KR": "k-pop kpop k-rnb krnb k-indie khiphop",
    "ID": "jakarta bandung dangdut",
    "BR": "mpb bossa-nova sertanejo",
    "CN": "c-pop mandopop",
    "HK": "cantopop",
    "NG": "afrobeats",
    "FR": "french-house chanson",
}


def normalize_tag(tag: str) -> str:
    return "-".join(tag.lower().replace("-", " ").split())


COUNTRY_TAGS = {
    tag: code for code, (_, _, _, tags) in COUNTRIES.items() for tag in tags.split()
}
SCENE_TAGS = {tag: code for code, tags in SCENES.items() for tag in tags.split()}


def country_from_tags(tags: list[tuple[str, int]]) -> str | None:
    """ISO code for the best-supported country in [(normalized tag, weight)]."""
    for lookup in (COUNTRY_TAGS, SCENE_TAGS):
        scores: dict[str, int] = {}
        for tag, weight in tags:
            if tag in lookup:
                scores[lookup[tag]] = scores.get(lookup[tag], 0) + weight
        if scores:
            return max(scores, key=scores.get)
    return None
