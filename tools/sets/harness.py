# Serves the app to headless Chrome, plus a bare page that exposes the engine for scripts.
import http.server,threading,os,pathlib
from playwright.sync_api import sync_playwright
APP=str(pathlib.Path(__file__).resolve().parents[2]/'app')
LAB=b"""<!DOCTYPE html><script type="importmap">{"imports":{"three":"./vendor/three.module.min.js","three-mesh-bvh":"./vendor/three-mesh-bvh.js"}}</script>
<script type="module">import * as T from 'three';import * as L from './js/library.js';import * as W from './js/world.js';import * as Mo from './js/motion.js';Object.assign(window,{T,L,W,Mo});await L.loadCatalog();window.ok=1</script>"""
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s,*a,**k):super().__init__(*a,directory=APP,**k)
    def log_message(s,*a):pass
    def do_GET(s):
        if s.path!='/__lab.html':return super().do_GET()
        s.send_response(200);s.send_header('content-type','text/html');s.end_headers();s.wfile.write(LAB)
def start():
    srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),H);threading.Thread(target=srv.serve_forever,daemon=True).start();return srv.server_port
def page(p,port,w=1280,h=800,url='/index.html',**k):
    o=dict(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    if os.environ.get('CHROME'):o['executable_path']=os.environ['CHROME']
    else:o['channel']='chrome'
    b=p.chromium.launch(**o);pg=b.new_page(viewport=dict(width=w,height=h),**k)
    pg.on('pageerror',lambda e:print('ERR',e));pg.goto(f'http://127.0.0.1:{port}{url}');return b,pg
