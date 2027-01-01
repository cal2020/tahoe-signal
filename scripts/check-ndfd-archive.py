#!/usr/bin/env python3
"""Inspect actual GRIB2 product-status metadata, not filenames or catalogs.

A code 0 is necessary, not sufficient: exact source lineage, spatial/elevation
identity, interval boundaries and coverage must also be independently verified.
Never decode or admit test-product quantitative totals as operational forecasts.
"""
import argparse
import hashlib
import json
from pathlib import Path

def inspect(path):
    data = path.read_bytes()
    cursor, messages = 0, []
    while True:
        start = data.find(b'GRIB', cursor)
        if start < 0:
            break
        if start + 16 > len(data) or data[start+7] != 2:
            raise ValueError('not a complete GRIB2 indicator section')
        length = int.from_bytes(data[start+8:start+16], 'big')
        end = start + length
        if length < 41 or end > len(data) or data[end-4:end] != b'7777':
            raise ValueError('invalid or incomplete GRIB2 message')
        section_start = start + 16
        section_length = int.from_bytes(data[section_start:section_start+4], 'big')
        if section_length < 21 or section_start+section_length >= end-4 or data[section_start+4] != 1:
            raise ValueError('missing or malformed GRIB2 identification section')
        # WMO Table 1.3: octet 20 of section 1 (zero-based index 19).
        status = data[section_start+19]
        ref = data[section_start+12:section_start+19]
        messages.append({'offset':start,'length':length,'statusCode':status,
                         'referenceTimeFields': [int.from_bytes(ref[:2],'big'), *ref[2:]]})
        cursor = end
    if not messages:
        raise ValueError('no complete GRIB2 message')
    return {'file':path.name,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),
            'messages':messages,'statusCodes':sorted({m['statusCode'] for m in messages}),
            'operationalStatusOnly':all(m['statusCode']==0 for m in messages),
            'admittedAsOriginalForecast':False}

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('files',nargs='+',type=Path)
    args=parser.parse_args()
    results=[]
    for path in args.files:
        try:
            results.append(inspect(path))
        except (ValueError,OSError) as exc:
            results.append({'file':path.name,'error':str(exc),'admittedAsOriginalForecast':False})
    print(json.dumps({'statusTable':'https://www.nco.ncep.noaa.gov/pmb/docs/grib2/grib2_doc/grib2_table1-3.shtml','results':results},indent=2))
