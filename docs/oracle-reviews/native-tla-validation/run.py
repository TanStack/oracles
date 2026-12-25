"""Reproduce independent model validation; requires Python, Node and Java.

The models come from --db. The TLA engine and both checksum-pinned TLC jars
are explicit inputs. No repository files or installed dependencies are changed.
"""
import argparse
import json
from pathlib import Path
import runpy
import subprocess
import sys

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--db', required=True, type=Path)
parser.add_argument('--engine', required=True, type=Path)
parser.add_argument('--tlc-classic', required=True, type=Path)
parser.add_argument('--tlc-native', required=True, type=Path)
parser.add_argument('--output', required=True, type=Path)
args = parser.parse_args()
here = Path(__file__).resolve().parent
output = args.output.resolve()
output.mkdir(parents=True, exist_ok=False)
prepare = runpy.run_path(str(here/'prepare-cases.py'))['prepare']
protocol, native = prepare(args.db.resolve(), output/'models')
checks = [
    ('protocol', protocol, args.tlc_classic,
     '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88'),
    ('native', native, args.tlc_native,
     'b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7'),
]
results = []
failed = False
for name, root, jar, checksum in checks:
    command = [sys.executable, str(here/'validate.py'), '--root', str(root),
               '--engine', str(args.engine.resolve()), '--jar', str(jar.resolve()),
               '--jar-sha256', checksum, '--node-runner', str(here/'check-case.mjs'),
               '--output', str(output/name)]
    result = subprocess.run(command)
    failed |= result.returncode != 0
    receipt = output/name/'results.json'
    if receipt.exists(): results.extend(json.loads(receipt.read_text())['results'])
(output/'results.json').write_text(json.dumps(dict(
    allExpectedOutcomesMatched=not failed, cases=len(results), results=results,
), indent=2)+'\n')
raise SystemExit(1 if failed else 0)
