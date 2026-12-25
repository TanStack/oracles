"""Prepare independent model checks without changing the DB checkout.

The original configurations and their expected faults come from each model's
existing evidence. Native observation assertions restate the two adopted
truncate-readiness laws; deliberate model faults calibrate those assertions.
"""
from pathlib import Path
import hashlib
import json
import shutil

RECEIPT_FAULTS = {
    'fault-held-truncate': 'TruncateVisibleOnAcceptance',
    'fault-recovery-cycle': 'RecoveryCanFinishAfterTruncate',
    'fault-early-demand': 'DemandSuccessHasAppliedEvidence',
    'fault-late-acceptance': 'AcceptedSignalFollowsAcceptance',
    'fault-early-acceptance': 'AcceptedSignalFollowsAcceptance',
    'fault-retained-pre': 'VisibleBaseFollowsLatest',
    'fault-missing-fresh': 'VisibleBaseFollowsLatest',
    'cover-self-demand': 'SelfDemandCycleUnreachable',
}
READINESS_FAULTS = {
    'weak-old-rule': 'ReadyWhenCovered',
    'weak-ignore-eager': 'ReadyMeansCovered',
    'weak-effect-no-takeover': 'ConsumersAgree',
    'weak-effect-abort-latch': 'NoSpuriousFailure',
    'weak-abort-is-failure': 'NoSpuriousFailure',
    'weak-settle-without-rows': 'RowsAtReady',
    'weak-retry-no-renew': 'NoSpuriousFailure',
    'weak-recompute': 'Monotone',
    'weak-window-early': 'ReadyMeansCovered',
}
STATE_PROPERTIES = [
    'BoundaryTypeOK', 'ReplacementRowsApply', 'HeldOptimisticRowSurvives',
    'LaterReplacementIsEmpty', 'ReplacementPublicationsAgree',
    'ReentrantEntered', 'ReentrantStatusSequence', 'ReentrantFinalRows',
]
ACTION_PROPERTIES = [
    'FailedRunRemainsError', 'PreserveIntentKeepsStatus',
    'ReadyIntentMakesReady', 'ReentrantFinalIntent', 'ErrorIsTerminal',
]
RECEIPT_PROPERTIES = [
    'TypeOK', 'AcceptedSignalFollowsAcceptance',
    'AppliedReceiptsFollowVisibility', 'TruncateVisibleOnAcceptance',
    'RecoveryCanFinishAfterTruncate', 'DemandSuccessHasAppliedEvidence',
    'QueuedPreDrainedByTruncate', 'VisibleBaseFollowsLatest',
]


def native_config(family, held):
    constants = dict(
        HoldTruncate=False, WaitForVisibility=False, EarlyDemandSuccess=False,
        DelayAcceptanceSignal=False, FaultEarlyAcceptanceSignal=False,
        FaultRetainPreOnTruncate=False, FaultSkipFreshApply=False,
        InitiallyPersisting=held, DemandCaller='external', Family=family,
    )
    lines = ['INIT BoundaryInit', 'NEXT BoundaryNext', 'ALIAS Observation',
             'CHECK_DEADLOCK FALSE', 'CONSTANTS']
    for key, value in constants.items():
        encoded = ('TRUE' if value else 'FALSE') if isinstance(value, bool) else json.dumps(value)
        lines.append(f'{key} = {encoded}')
    return '\n'.join(lines + ['INVARIANTS'] + RECEIPT_PROPERTIES) + '\n'


def write_cases(directory, cases):
    (directory/'cases.json').write_text(json.dumps(cases, indent=2)+'\n')
    hashes = {str(p.relative_to(directory)): hashlib.sha256(p.read_bytes()).hexdigest()
              for p in sorted(directory.rglob('*')) if p.is_file()}
    (directory/'input-hashes.json').write_text(json.dumps(hashes, indent=2)+'\n')


def prepare(db, output):
    here = Path(__file__).resolve().parent
    protocol = output/'protocol'; native = output/'native'
    protocol.mkdir(parents=True, exist_ok=True); native.mkdir(parents=True, exist_ok=True)
    families = {
        'receipt': db/'review-evidence/cache-receipt-tla',
        'retirement': db/'review-evidence/deletion-tla',
        'readiness': db/'docs/contributing/oracle-reviews/progressive-source-readiness-tla',
    }
    cases = []
    for family, source in families.items():
        target = protocol/family; target.mkdir(exist_ok=True)
        for path in sorted(list(source.glob('*.tla')) + list(source.glob('*.cfg'))):
            shutil.copy2(path, target/path.name)
        if family == 'retirement':
            cases.extend(dict(family=family, **case)
                         for case in json.loads((source/'checks.json').read_text()))
            continue
        faults = RECEIPT_FAULTS if family == 'receipt' else READINESS_FAULTS
        for path in sorted(source.glob('*.cfg')):
            name = path.stem
            if not name.startswith('safe') and name not in faults:
                raise ValueError('Unclassified configuration: '+str(path))
            case = dict(family=family, name=name,
                        module='ReceiptSettlement' if family == 'receipt' else 'InitialReadiness')
            if name in faults: case['violation'] = faults[name]
            cases.append(case)
    write_cases(protocol, cases)
    source = families['receipt']
    original = (source/'TruncateObservations.tla').read_text()
    if (source/'TruncateValidation.tla').read_bytes() != (here/'TruncateValidation.tla').read_bytes():
        raise ValueError('The native validation module differs from the recorded checks')
    configs = {name: native_config(family, held) for name, family, held in [
        ('replacement-unheld', 'replacement', False),
        ('replacement-held', 'replacement', True), ('reentrant', 'reentrant', False),
    ]}
    cases = []

    def write_variant(name, model, config):
        target = native/name; target.mkdir(exist_ok=True)
        shutil.copy2(source/'ReceiptSettlement.tla', target/'ReceiptSettlement.tla')
        shutil.copy2(here/'TruncateValidation.tla', target/'TruncateValidation.tla')
        (target/'TruncateObservations.tla').write_text(model)
        (target/'validate.cfg').write_text(config)

    for name, config in configs.items():
        write_variant(name, original, config+'\nINVARIANTS\n'+'\n'.join(STATE_PROPERTIES)+
                      '\nPROPERTIES\n'+'\n'.join(ACTION_PROPERTIES)+'\n')
        (native/name/'boundary.cfg').write_text(config)
        cases.append(dict(family=name, name='validate', module='TruncateValidation'))
    for fault in json.loads((here/'model-faults.json').read_text()):
        if fault['find'] not in original:
            raise ValueError('Missing formal-fault anchor: '+fault['name'])
        directive = 'PROPERTIES' if fault['violation'] in ACTION_PROPERTIES else 'INVARIANTS'
        write_variant(fault['name'], original.replace(fault['find'], fault['replace']),
                      configs[fault['base']]+'\n'+directive+'\n'+fault['violation']+'\n')
        cases.append(dict(family=fault['name'], name='validate', module='TruncateValidation',
                          violation=fault['violation']))
    write_cases(native, cases)
    return protocol, native
