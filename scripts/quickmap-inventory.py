"""Independent Caltrans KML identifier inventory. Never output ticket IDs or descriptions."""
import json
import re
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser

LIMIT = 3_000_000

class Description(HTMLParser):
    def __init__(self):
        super().__init__()
        self.text = []

    def handle_data(self, data):
        self.text.append(data)


def local(tag):
    return tag.rsplit('}', 1)[-1]


def inventory(raw):
    if len(raw) > LIMIT or b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        raise ValueError('invalid XML')
    root = ET.fromstring(raw)
    if local(root.tag) != 'kml' or not any(local(n.tag) == 'name' and n.text == 'CHP Incidents' for n in root.iter()):
        raise ValueError('wrong product')
    places = [n for n in root.iter() if local(n.tag) == 'Placemark']
    if len(places) > 5000:
        raise ValueError('oversize inventory')
    ids, invalid = [], 0
    for p in places:
        d = [n.text for n in p if local(n.tag) == 'description']
        if len(d) != 1 or not d[0]:
            invalid += 1
            continue
        h = Description()
        h.feed(d[0])
        h.close()
        matches = set(re.findall(r'\bCHP\s+Incident\s+(\d{6}(?:[A-Z]{2}|INFSP|LAFSP|BCFSP)\d{4,6})\b', ' '.join(h.text)))
        if len(matches) != 1:
            invalid += 1
            continue
        ids.append(matches.pop())
    unique = set(ids)
    duplicates = len(ids) - len(unique)
    return {'listed': len(places), 'recognizedUniqueIdentifiers': len(unique), 'invalid': invalid, 'duplicates': duplicates,
            'completeIdentityInventory': bool(places) and invalid == duplicates == 0,
            'bcfsp': sum('BCFSP' in i for i in unique)}


if __name__ == '__main__':
    try:
        print(json.dumps(inventory(sys.stdin.buffer.read(LIMIT + 1))))
    except (ValueError, ET.ParseError, UnicodeError):
        # Do not print exception messages: parsers can quote private source text.
        sys.exit(1)
