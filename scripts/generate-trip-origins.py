"""Rebuild the bundled 2026 Census CA/NV place directory from the official ZIP.

Usage: python scripts/generate-trip-origins.py /path/to/2026_Gaz_place_national.zip
The representative coordinates only classify a conservative west approach.
Other local route anchors are explicitly listed; this is not a routing graph.
"""
import csv
import io
import json
import pathlib
import re
import sys
import zipfile

SOURCE = 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_place_national.zip'
# Regional anchors are candidate corridor groups, not directions to a point.
ANCHORS = {
    'CA': {
        'Carnelian Bay': 'kings-beach', 'Tahoe Vista': 'kings-beach',
        'Dollar Point': 'tahoe-city', 'Sunnyside-Tahoe City': 'tahoe-city',
        'Tahoma': 'tahoe-city', 'Meyers': 'south-lake', 'Verdi': 'reno',
    },
    'NV': {
        'Verdi': 'reno', 'Mogul': 'reno', 'Sun Valley': 'reno',
        'Spanish Springs': 'reno', 'Cold Springs': 'reno', 'Lemmon Valley': 'reno',
        'Genoa': 'carson', 'Indian Hills': 'carson', 'Johnson Lane': 'carson',
        'Gardnerville Ranchos': 'carson', 'Dayton': 'carson',
        'New Washoe City': 'washoe', 'Washoe Valley': 'washoe',
        'Crystal Bay': 'incline', 'Kingsbury': 'zephyr',
        'Round Hill Village': 'zephyr', 'Skyland': 'zephyr', 'Lakeridge': 'zephyr',
        'Glenbrook': 'zephyr', 'Zephyr Cove': 'zephyr',
    }
}

def records(path):
    with zipfile.ZipFile(path) as archive:
        with archive.open('2026_Gaz_place_national.txt') as stream:
            rows = list(csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8'), delimiter='|'))
    result = []
    for row in rows:
        state = row['USPS']
        if state not in ('CA', 'NV'):
            continue
        name = re.sub(r' (?:CDP|city|town)$', '', row['NAME'], flags=re.I)
        lat, lon = float(row['INTPTLAT']), float(row['INTPTLONG'])
        anchor = ANCHORS[state].get(name, '')
        # Conservative Bay Area, Sacramento Valley and western foothills.
        # No automatic recommendation for distant/southern/eastern places.
        if not anchor and state == 'CA' and 37.35 <= lat <= 39.6 and lon <= -121.0:
            anchor = 'west'
        result.append([name, state, anchor])
    result.sort(key=lambda item: (item[0].casefold(), item[1]))
    assert len(result) >= 1600
    return result

if __name__ == '__main__':
    data = records(sys.argv[1])
    app = pathlib.Path('app.html')
    html = app.read_text()
    lines = [json.dumps(data[i:i+12], ensure_ascii=True, separators=(',', ':'))[1:-1]
             for i in range(0, len(data), 12)]
    block = '// BEGIN GENERATED 2026 CENSUS PLACES\nconst tripCensusPlaces=[\n' + ',\n'.join(lines) + '\n];\n// END GENERATED 2026 CENSUS PLACES'
    marker = '// BEGIN GENERATED 2026 CENSUS PLACES'
    if marker in html:
        html = re.sub(r'// BEGIN GENERATED 2026 CENSUS PLACES[\s\S]*?// END GENERATED 2026 CENSUS PLACES', lambda _: block, html, count=1)
    else:
        html = html.replace('function tripOriginName(id)', block + '\nfunction tripOriginName(id)', 1)
    app.write_text(html)
    print(f'Bundled {len(data)} CA/NV Census places from {SOURCE}')
