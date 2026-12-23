#!/usr/bin/env python3
"""Rebuild app/data from the source libraries.

    python3 tools/library/build.py --ldraw ~/ldraw --shadow ~/LDCadShadowLibrary

--ldraw   folder holding p/, parts/ and LDConfig.ldr (from the LDraw complete.zip)
--shadow  a clone of https://github.com/RolandMelkert/LDCadShadowLibrary
"""
import argparse, os, pathlib, runpy, sys
here = pathlib.Path(__file__).resolve().parent
a = argparse.ArgumentParser(); a.add_argument('--ldraw', required=True); a.add_argument('--shadow', required=True)
a.add_argument('--out', default=str(here.parent.parent / 'app' / 'data')); o = a.parse_args()
for d, need in ((o.ldraw, ('p', 'parts', 'LDConfig.ldr')), (o.shadow, ('p', 'parts'))):
    for n in need:
        if not (pathlib.Path(d).expanduser() / n).exists(): sys.exit(f'{n} tidak ada di {d}')
os.environ.update(LDRAW_DIR=str(pathlib.Path(o.ldraw).expanduser()), SHADOW_DIR=str(pathlib.Path(o.shadow).expanduser()), OUT_DIR=o.out)
sys.path.insert(0, str(here)); runpy.run_path(str(here / 'pack.py'), run_name='__main__')
