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


def corroborated_fsp(raw):
    if not raw or len(raw) > LIMIT or b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        return set()
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        return set()
    if root.tag != 'State':
        return set()
    blocks = root.findall('Dispatch') + root.findall('Center/Dispatch')
    if not blocks or len(blocks) != len(list(root.iter('Dispatch'))):
        return set()
    centers = [d.get('ID', '') for d in blocks]
    if len(centers) != len(set(centers)) or not all(re.fullmatch(r'[A-Z]{2}CC', c) for c in centers):
        return set()
    counts, valid = {}, set()
    for d, center in zip(blocks, centers):
        logs = d.findall('Log')
        if len(logs) != len(list(d.iter('Log'))):
            return set()
        for log in logs:
            ticket = log.get('ID', '')
            if not re.fullmatch(r'\d{6}(?:[A-Z]{2}|[A-Z]{2}FSP)\d{4,6}', ticket):
                return set()
            counts[ticket] = counts.get(ticket, 0) + 1
            if re.fullmatch(r'\d{6}[A-Z]{2}FSP\d{4,6}', ticket) and ticket[6:8] + 'CC' == center:
                valid.add(ticket)
    return {ticket for ticket in valid if counts[ticket] == 1}


def inventory(raw, dispatch=b''):
    verified = corroborated_fsp(dispatch)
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
        matches = set(re.findall(r'\bCHP\s+Incident\s+(\d{6}(?:[A-Z]{2}|[A-Z]{2}FSP)\d{4,6})\b', ' '.join(h.text)))
        if len(matches) != 1:
            invalid += 1
            continue
        ticket = matches.pop()
        if not re.fullmatch(r'\d{6}(?:[A-Z]{2}|INFSP|LAFSP|BCFSP|OCFSP)\d{4,6}', ticket) and ticket not in verified:
            invalid += 1
            continue
        ids.append(ticket)
    unique = set(ids)
    duplicates = len(ids) - len(unique)
    return {'listed': len(places), 'recognizedUniqueIdentifiers': len(unique), 'invalid': invalid, 'duplicates': duplicates,
            'completeIdentityInventory': bool(places) and invalid == duplicates == 0,
            'bcfsp': sum('BCFSP' in i for i in unique)}


if __name__ == '__main__':
    try:
        raw = sys.stdin.buffer.read(2 * LIMIT + 2)
        kml, _, dispatch = raw.partition(b"\x00")
        print(json.dumps(inventory(kml, dispatch)))
    except (ValueError, ET.ParseError, UnicodeError):
        # Do not print exception messages: parsers can quote private source text.
        sys.exit(1)
