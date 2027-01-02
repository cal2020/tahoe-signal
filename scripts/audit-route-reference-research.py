# One-time public USGS 3DEP cloud distribution audit.
# The GeoTIFF is read via bounded COG range reads; no recurring job or road observation.
import datetime, json, urllib.request, urllib.parse, xml.etree.ElementTree as ET
import rasterio, numpy as np
from rasterio.windows import Window
def stamp(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
out={"startedAt":stamp(),"scope":"USGS staged bare-earth 1/3 arc-second GeoTIFF: sample the exact forecast references and immediate neighboring raster pixels. Terrain estimate, not surveyed highway surface, current road condition or proof of travel.","rows":[]}
bucket="https://prd-tnm.s3.amazonaws.com/"
prefix="StagedProducts/Elevation/13/TIFF/current/n39w120/"
try:
    listing=bucket+"?"+urllib.parse.urlencode({"list-type":"2","prefix":prefix,"max-keys":30})
    req=urllib.request.Request(listing,headers={"User-Agent":"Ridgepop source audit (bounded public terrain read)"})
    with urllib.request.urlopen(req,timeout=20) as res:
        body=res.read(200000)
        out["inventory"]={"http":res.status,"url":listing}
    root=ET.fromstring(body)
    ns={"s":"http://s3.amazonaws.com/doc/2006-03-01/"}
    out["inventory"]["truncated"]=root.findtext("s:IsTruncated",namespaces=ns)
    products=[{"key":item.findtext("s:Key",namespaces=ns),"size":item.findtext("s:Size",namespaces=ns),"lastModified":item.findtext("s:LastModified",namespaces=ns),"etag":item.findtext("s:ETag",namespaces=ns)} for item in root.findall("s:Contents",ns)]
    out["inventory"]["products"]=products
    matches=[p for p in products if p["key"]==prefix+"USGS_13_n39w120.tif"]
    if len(matches)!=1 or out["inventory"]["truncated"]!="false": raise RuntimeError("Exact unique current 1/3 arc-second product not established")
    product=matches[0]
    url=bucket+urllib.parse.quote(product["key"],safe="/")
    out["product"]={**product,"url":url}
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",GDAL_HTTP_TIMEOUT="15",GDAL_HTTP_MAX_RETRY="0",GDAL_HTTP_CONNECTTIMEOUT="10",VSI_CACHE="TRUE",VSI_CACHE_SIZE="1048576"):
        with rasterio.open("/vsicurl/"+url) as ds:
            out["raster"]={"driver":ds.driver,"crs":str(ds.crs),"width":ds.width,"height":ds.height,"resolution":list(ds.res),"bounds":list(ds.bounds),"units":list(ds.units),"nodata":ds.nodata,"tags":{k:v for k,v in ds.tags().items() if k in ("AREA_OR_POINT","TIFFTAG_DATETIME","TIFFTAG_IMAGEDESCRIPTION")}}
            if ds.crs is None or not ds.crs.is_geographic or ds.count!=1: raise RuntimeError("Unrecognized USGS terrain CRS or band scope")
            # NAD83/WGS84 coordinate conversion, explicit horizontal transform.
            from rasterio.warp import transform
            for name,lat,lon,posted in [("Daggett Pass",38.976522,-119.888738,7334),("Luther Pass",38.7871,-119.9428,7740)]:
                xs,ys=transform("EPSG:4326",ds.crs,[lon],[lat])
                row,col=ds.index(xs[0],ys[0])
                if not 1<=row<ds.height-1 or not 1<=col<ds.width-1: raise RuntimeError("Reference outside complete neighborhood")
                data=ds.read(1,window=Window(col-1,row-1,3,3),masked=True)
                if data.count()!=9 or not np.isfinite(data.data).all(): raise RuntimeError("Missing/masked terrain pixels")
                vals=[float(x) for x in data.data.ravel()]
                out["rows"].append({"name":name,"lat":lat,"lon":lon,"postedHighwayFt":posted,"row":int(row),"col":int(col),"pixelCenter":list(ds.xy(row,col)),"meters":vals,"centerTerrainFt":round(vals[4]/.3048,2),"minTerrainFt":round(min(vals)/.3048,2),"maxTerrainFt":round(max(vals)/.3048,2)})
except Exception as e: out["error"]=str(e)[:600]
out["finishedAt"]=stamp()
print(json.dumps(out,allow_nan=False))
