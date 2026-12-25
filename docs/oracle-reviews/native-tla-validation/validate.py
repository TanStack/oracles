"""Check one prepared manifest with tla-ts and a checksum-pinned TLC.

A named counterexample is different from a parser, evaluation, resource or
harness failure. Positive checks must finish, not merely stop successfully.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time

CASE_DEADLINE_SECONDS = 300
VIOLATIONS = {'invariant-violation', 'property-violation', 'liveness-violation'}


def parse_tlc_output(text, exit_code, case, configuration):
    names = re.findall(r'(?:Invariant|Action property) ([A-Za-z0-9_]+) is violated', text)
    temporal = 'Temporal properties were violated' in text
    name = names[0] if names else None
    if names:
        status = 'invariant-violation'
    elif temporal:
        status = 'liveness-violation'
        # TLC's generic temporal message does not name the failed property.
        # Infer it only for a manifest control with exactly that one property.
        properties = re.findall(r'^PROPERTY\s+(\w+)\s*$', configuration, re.M)
        if case.get('temporal') and properties == [case['violation']]:
            name = case['violation']
    elif exit_code == 0 and 'No error has been found' in text:
        status = 'success'
    else:
        status = 'error'
    result = dict(status=status, violation=name,
                  traceActions=re.findall(r'^State \d+: <([^>]+)>', text, re.M))
    counts = re.findall(
        r'([\d,]+) states generated, ([\d,]+) distinct states found, '
        r'([\d,]+) states left on queue', text,
    )
    if counts:
        result.update(zip(
            ['generatedStates', 'distinctStates', 'queuedStates'],
            [int(value.replace(',', '')) for value in counts[-1]],
        ))
    return result


def matches_expected(result, case, engine, exit_code):
    expected = case.get('violation')
    if expected:
        return (result['status'] in VIOLATIONS
                and result.get('violation') == expected
                and (engine != 'tlc' or exit_code != 0))
    return (exit_code == 0 and result['status'] == 'success'
            and result.get('queuedStates') == 0)


def check_case(case, engine, args, base):
    directory = args.root/case['family']
    configuration = directory/(case['name']+'.cfg')
    if engine == 'tlc':
        command = [
            'java', '-Xmx6g', '-XX:+UseParallelGC', '-cp', str(args.jar),
            'tlc2.TLC', '-deadlock', '-seed', '1', '-fp', '0', '-workers', '1',
            '-metadir', str(base/'states'), '-config', configuration.name,
            case['module'],
        ]
    else:
        command = [
            'node', '--max-old-space-size=8192', str(args.node_runner),
            str(args.engine), str(directory/(case['module']+'.tla')),
            str(configuration),
        ]
    started = time.monotonic()
    try:
        process = subprocess.run(
            command, cwd=directory, text=True, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, timeout=CASE_DEADLINE_SECONDS,
        )
        (base/(engine+'.log')).write_text(process.stdout)
        result = (parse_tlc_output(process.stdout, process.returncode, case,
                                   configuration.read_text())
                  if engine == 'tlc' else json.loads(process.stdout.splitlines()[-1]))
        result.update(exitCode=process.returncode,
                      matched=matches_expected(result, case, engine, process.returncode))
    except subprocess.TimeoutExpired as error:
        captured = error.stdout or b''
        if isinstance(captured, bytes): captured = captured.decode(errors='replace')
        (base/(engine+'.log')).write_text(captured)
        result = dict(status='timeout', matched=False)
    except Exception as error:
        result = dict(status='harness-error', matched=False, error=str(error))
    result['seconds'] = round(time.monotonic()-started, 3)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ['root', 'engine', 'jar', 'node-runner', 'output']:
        parser.add_argument('--'+name, required=True, type=lambda value: Path(value).resolve())
    parser.add_argument('--jar-sha256', required=True)
    args = parser.parse_args()
    digest = hashlib.sha256(args.jar.read_bytes()).hexdigest()
    if digest != args.jar_sha256:
        raise SystemExit('Unexpected TLC JAR checksum')
    version = json.loads((args.engine.parent.parent/'package.json').read_text())['version']
    if version != '0.0.24':
        raise SystemExit('Expected tla@0.0.24, received '+version)
    cases = json.loads((args.root/'cases.json').read_text())
    args.output.mkdir(parents=True, exist_ok=True)
    results = []
    for case in cases:
        base = args.output/case['family']/case['name']
        base.mkdir(parents=True, exist_ok=True)
        record = dict(case=case, engines={})
        for engine in ['tlc', 'tla-ts']:
            result = check_case(case, engine, args, base)
            record['engines'][engine] = result
            compact = {key: value for key, value in result.items()
                       if key not in ['trace', 'failureTrace', 'traceActions']}
            print(json.dumps(dict(case=case['family']+'/'+case['name'],
                                  engine=engine, **compact)), flush=True)
        classic, native = record['engines'].values()
        record['matched'] = classic['matched'] and native['matched']
        record['sameDistinctStates'] = (
            classic.get('distinctStates') == native.get('distinctStates')
            if 'violation' not in case and record['matched'] else None
        )
        if record['sameDistinctStates'] is False:
            record['matched'] = False
        results.append(record)
        (args.output/'results.json').write_text(json.dumps(
            dict(cases=len(cases), results=results), indent=2,
        )+'\n')
    print(json.dumps(dict(checked=len(results), matched=sum(r['matched'] for r in results),
                          unexpected=[r['case'] for r in results if not r['matched']])), flush=True)
    raise SystemExit(0 if all(r['matched'] for r in results) else 1)


if __name__ == '__main__':
    main()
