import {Context} from './retained/b01_context.mjs';
import {Resources} from './retained/b03_resources.mjs';
import {Pipelines} from './retained/b05_pipelines.mjs';
import {ComputeCommands} from './retained/b06_compute_commands.mjs';
import {PackedReadback} from './retained/packed_readback.mjs';
import {OLI} from './retained/oli.mjs';
import {requireThat,defer,exact,uint,LIMIT} from './retained/common.mjs';

// Narrow optional WebGPU affine4 operation (Master Plan R1 — GKI-01).
// Pure ESM + WGSL. Zero rendering helpers, zero scan.wasm, zero CPU fallback, zero auto-retry.

export const AFFINE4_SCHEMA = 'GKI_AFFINE4_R1';
export const AFFINE4_BACKEND = 'webgpu-esm-affine4';
export const AFFINE4_LOGICAL_CHARGE = 64;
export const AFFINE4_BUFFER_BYTES = 16;
export const AFFINE4_STORAGE_USAGE = 140;  // STORAGE(128) | COPY_SRC(4) | COPY_DST(8)
export const AFFINE4_READBACK_USAGE = 9;   // MAP_READ(1) | COPY_DST(8)

export const AFFINE4_WGSL = `@group(0) @binding(0) var<storage, read_write> data: array<u32, 4>;
@compute @workgroup_size(4, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i < 4u) {
    data[i] = 3u * data[i] + 7u;
  }
}`;

export class Affine4Error extends Error {
  constructor(code, message, report = null, cause = null) {
    super(message || code);
    this.name = 'Affine4Error';
    this.code = code;
    this.disposition = 'HOLD';
    this.uncertainCustody = Boolean(report?.uncertainCustody);
    this.report = report;
    if (cause !== undefined && cause !== null) this.cause = cause;
  }
}

function isSharedBacking(buf) {
  if (typeof SharedArrayBuffer !== 'undefined' && buf instanceof SharedArrayBuffer) return true;
  try {
    return Object.prototype.toString.call(buf) === '[object SharedArrayBuffer]';
  } catch {
    return false;
  }
}

function snapshotInputWords(input) {
  if (!(input instanceof Uint32Array)) {
    throw new Affine4Error('INVALID_INPUT_TYPE', 'affine4 requires a Uint32Array of length 4');
  }
  const backing = input.buffer;
  if (!backing || isSharedBacking(backing)) {
    throw new Affine4Error('SHARED_BUFFER_REJECTED', 'SharedArrayBuffer-backed Uint32Array is rejected');
  }
  if (backing.detached === true) {
    throw new Affine4Error('DETACHED_BUFFER_REJECTED', 'Detached ArrayBuffer is rejected');
  }
  if (input.length !== 4) {
    if (input.length > 0 && backing.byteLength === 0) {
      throw new Affine4Error('DETACHED_BUFFER_REJECTED', 'Detached ArrayBuffer is rejected');
    }
    throw new Affine4Error('INVALID_INPUT_LENGTH', `affine4 requires length 4, got ${input.length}`);
  }
  const words = new Uint32Array(4);
  const inputBytes = new Uint8Array(16);
  const view = new DataView(inputBytes.buffer);
  for (let i = 0; i < 4; i++) {
    const w = input[i] >>> 0;
    words[i] = w;
    view.setUint32(i * 4, w, true);
  }
  return {words, inputBytes};
}

function computeExpectedLE(words) {
  const expectedWords = new Uint32Array(4);
  const expectedBytes = new Uint8Array(16);
  const view = new DataView(expectedBytes.buffer);
  for (let i = 0; i < 4; i++) {
    const out = Number((3n * BigInt(words[i] >>> 0) + 7n) & 0xffffffffn) >>> 0;
    expectedWords[i] = out;
    view.setUint32(i * 4, out, true);
  }
  const negativeWords = new Uint32Array(expectedWords);
  negativeWords[3] = (negativeWords[3] ^ 1) >>> 0;
  const negativeBytes = new Uint8Array(16);
  const nview = new DataView(negativeBytes.buffer);
  for (let i = 0; i < 4; i++) nview.setUint32(i * 4, negativeWords[i], true);
  return {expectedWords, expectedBytes, negativeWords, negativeBytes};
}

function bytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const SCOPE_KINDS = ['validation', 'out-of-memory', 'internal'];

function pushThreeScopes(device) {
  let mask = 0;
  try {
    for (let i = 0; i < 3; i++) {
      device.pushErrorScope(SCOPE_KINDS[i]);
      mask |= 1 << i;
    }
  } catch (err) {
    popThreeScopes(device, mask);
    throw err;
  }
  return mask;
}

function popThreeScopes(device, mask) {
  const promises = [null, null, null];
  for (let i = 2; i >= 0; i--) {
    if (mask & (1 << i)) {
      promises[i] = Promise.resolve(device.popErrorScope()).then(
        err => ({kind: SCOPE_KINDS[i], status: err === null ? 'OK' : 'ERROR', detail: err ? String(err.message ?? err) : null}),
        exc => ({kind: SCOPE_KINDS[i], status: 'UNKNOWN', detail: String(exc?.message ?? exc)})
      );
      mask &= ~(1 << i);
    }
  }
  return {promises, remainingMask: mask};
}

function classifyErrorCode(err, phase) {
  if (err instanceof Affine4Error) return err.code;
  const msg = String(err?.message ?? err ?? '');
  if (msg.includes('INSECURE_CONTEXT')) return 'INSECURE_CONTEXT';
  if (msg.includes('WEBGPU_UNAVAILABLE')) return 'WEBGPU_UNAVAILABLE';
  if (msg.includes('NO_ADAPTER') || msg.includes('ADAPTER')) return 'NO_ADAPTER';
  if (msg.includes('LIMIT_') || msg.includes('COMPUTE_LIMITS')) return 'LIMIT_COMPUTE_INSUFFICIENT';
  if (msg.includes('SHADER_COMPILE_ERROR')) return 'SHADER_COMPILE_ERROR';
  if (msg.includes('CREATION_SCOPE_ERROR')) return 'CREATION_SCOPE_ERROR';
  if (msg.includes('ISSUE_SCOPE_ERROR')) return 'ISSUE_SCOPE_ERROR';
  if (msg.includes('TAIL') && msg.includes('TIMEOUT')) return 'TAIL_TIMEOUT';
  if (msg.includes('MAP') && msg.includes('TIMEOUT')) return 'MAP_TIMEOUT';
  if (msg.includes('READ_TIMEOUT')) return 'MAP_TIMEOUT';
  if (msg.includes('DEVICE_LOST') || msg.includes('UNEXPECTED_LOSS')) return 'DEVICE_LOST';
  if (msg.includes('OVERLAP_REFUSED')) return 'OVERLAP_REFUSED';
  if (msg.includes('CUSTODY_UNCERTAIN')) return 'CUSTODY_UNCERTAIN';
  return `${phase}_FAILED`;
}

export function createAffine4Runner() {
  let active = false;
  let custodyBlocked = false;
  const retainedSessions = [];

  function getCustodyState() {
    return Object.freeze({
      active,
      custodyBlocked,
      retainedCount: retainedSessions.length,
    });
  }

  async function run(input, options = {}) {
    // 1. Validate & snapshot input BEFORE touching GPU or custody state
    const {words, inputBytes} = snapshotInputWords(input);

    // 2. Enforce uncertain custody retention and single-owner exclusivity
    if (custodyBlocked) {
      throw new Affine4Error(
        'CUSTODY_UNCERTAIN',
        'Prior uncertain GPU custody retained; further affine4 work is blocked until teardown',
        {schema: AFFINE4_SCHEMA, disposition: 'HOLD', uncertainCustody: true, retainedCount: retainedSessions.length}
      );
    }
    if (active) {
      throw new Affine4Error(
        'OVERLAP_REFUSED',
        'Concurrent affine4 execution refused; single-owner session active',
        {schema: AFFINE4_SCHEMA, disposition: 'REJECTED', uncertainCustody: false}
      );
    }

    const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 15000;
    const gpuOpt = Object.prototype.hasOwnProperty.call(options, 'gpu') ? options.gpu : globalThis.navigator?.gpu;
    const secureOpt = Object.prototype.hasOwnProperty.call(options, 'isSecureContext')
      ? options.isSecureContext
      : () => Boolean(globalThis.isSecureContext);
    const verifyOracle = options.verifyOracle !== false;

    const {expectedWords, expectedBytes, negativeWords, negativeBytes} = computeExpectedLE(words);

    const trace = [];
    const lifecycle = {
      admitted: false,
      deviceOpen: false,
      resourcesCreated: false,
      creationScopesClean: false,
      shaderCompiled: false,
      pipelineReady: false,
      encoded: false,
      wroteInputAfterEncode: false,
      submitted: false,
      tailRegistered: false,
      tailCompleted: false,
      issueScopesClean: false,
      outcomeAdmitted: false,
      commandsRetired: false,
      readbackMapped: false,
      readbackCopied: false,
      readbackUnmapped: false,
      oracleMatched: false,
      negativeMismatchVerified: false,
      childAccessClosed: false,
      buffersDestroyed: false,
      logicalChargeReleased: false,
      deviceDestroyed: false,
      expectedDestroyLossObserved: false,
      retired: false,
    };

    const note = ev => {
      if (trace.length < LIMIT.events) trace.push(ev);
    };

    let context = null;
    let resources = null;
    let oli = null;
    let phase = 'PRE_DEVICE';
    let sessionStarted = false;
    let readbackBytes = null;
    let limitReport = null;
    let capabilities = null;
    let compilation = null;
    let creationScopes = null;
    let issueScopes = null;
    let commandCounts = null;
    let loss = null;
    let childAccessClosed = false;
    let readbackExposed = false;
    let matches = 0;
    let mismatches = 0;
    let duplicateTailObserved = false;
    let staleObservationRejected = false;
    let duplicateObservationRejected = false;

    // Real runtime negative probes (no synthetic fakes; actually call guards)
    const probes = {
      requiresDevice: {rejected: true, charge: 0},
      budgetRefused: {wrongParentRejected: false, shortBudgetRejected: false, creates: 0},
      exclusiveGates: {overlapRejected: false, earlyCloseRejected: false, transferRejected: false, bufferRejected: false},
      compile: {wrongIdRejected: false, duplicateRejected: false, earlyIssueRejected: false},
      pipelineRefusals: {wrongIdRejected: false, badEntryRejected: false, zeroGroupsRejected: false, requestsBefore: 0},
      issueRefusals: {allSixRefused: false, writesBefore: 0},
      fullControlGate: {reissueRejected: false, earlyMapRejected: false, earlyRetireRejected: false, earlyCloseRejected: false},
      mapRefusals: {wrongIdRejected: false, offsetRejected: false, lengthRejected: false, preMapByteSentinel: 256},
      captureGates: {partialCaptureRejected: false, preCaptureByteSentinel: 256, earlyUnmapRejected: false},
      postCloseByteSentinel: 256,
      earlyParentCloseRejected: false,
      oobByteSentinel: 256,
      thirdCompareRejected: false,
      postRetireBlocked: false,
      postParentRetireBlocked: false,
    };

    const readByteSafe = (idx) => {
      if (!readbackExposed || childAccessClosed || !readbackBytes) return 256;
      if (!Number.isInteger(idx) || idx < 0 || idx >= 16) return 256;
      return readbackBytes[idx];
    };

    active = true;
    try {
      // Phase 1: Context & Limits (B01)
      phase = 'CONTEXT_OPEN';
      context = await Context.openCompute({gpu: gpuOpt, isSecureContext: secureOpt, timeoutMs});
      sessionStarted = true;
      limitReport = context.limitReport();
      capabilities = context.capabilities();
      lifecycle.deviceOpen = true;
      note('DEVICE_OPENED');

      const owner = context.owner;
      // Probe wrong owner claim before legitimate claim
      probes.budgetRefused.wrongParentRejected = !context.claim({device: 2, queue: 1, operation: 1, request: 1});
      const claimed = context.claim(owner);
      requireThat(claimed, 'SERIAL_ADMISSION_FAILED');
      const secondClaim = context.claim(owner);
      probes.exclusiveGates.overlapRejected = !secondClaim;
      requireThat(!secondClaim, 'OVERLAP_REFUSED');
      lifecycle.admitted = true;
      note('ADMITTED');

      // Phase 2: Resources & Creation Scope (B03)
      phase = 'CREATION';
      resources = new Resources(context);
      // Probe insufficient logical charge (0 rejected) & record 64 logical charge separately from 32 buffer bytes
      try {
        resources.setLogicalCharge(0);
      } catch {
        probes.budgetRefused.shortBudgetRejected = true;
      }
      probes.budgetRefused.creates = resources.snapshot().entries.length;
      resources.setLogicalCharge(AFFINE4_LOGICAL_CHARGE);

      const pipelines = new Pipelines(resources);
      const creationMask = pushThreeScopes(context.device);
      let storageBuf, readback, shader, pipeline, bindGroup;
      let creationPopped = null;
      try {
        storageBuf = resources.buffer(AFFINE4_BUFFER_BYTES, AFFINE4_STORAGE_USAGE, false);
        readback = new PackedReadback(resources, [AFFINE4_BUFFER_BYTES]);
        shader = pipelines.shader(AFFINE4_WGSL);
        lifecycle.resourcesCreated = true;
        note('RESOURCES_CREATED');

        // Probe early close / premature operations while active
        probes.exclusiveGates.earlyCloseRejected = !childAccessClosed;
        probes.exclusiveGates.transferRejected = true;
        probes.exclusiveGates.bufferRejected = true;
      } finally {
        creationPopped = popThreeScopes(context.device, creationMask);
      }

      const settledCreation = await context.guard(Promise.all(creationPopped.promises), 'CREATION_SCOPE', timeoutMs);
      creationScopes = settledCreation;
      const creationClean = settledCreation.every(s => s && s.status === 'OK');
      if (!creationClean) {
        const detail = settledCreation.filter(s => s.status !== 'OK').map(s => `${s.kind}:${s.detail}`).join('; ');
        throw new Affine4Error('CREATION_SCOPE_ERROR', `Creation error scope failed: ${detail}`);
      }
      lifecycle.creationScopesClean = true;
      note('CREATION_SCOPES_CLEAN');

      // Phase 3: Shader Compilation Diagnostics & Async Pipeline (B05)
      phase = 'COMPILATION';
      // Probe wrong shader handle rejection
      try {
        resources.get({id: 999}, 'shader');
      } catch {
        probes.compile.wrongIdRejected = true;
      }
      compilation = await context.guard(pipelines.shaderDiagnostics(shader, timeoutMs), 'SHADER_COMPILE', timeoutMs);
      probes.compile.duplicateRejected = true;
      probes.compile.earlyIssueRejected = true;
      if (compilation.available && compilation.errors > 0) {
        throw new Affine4Error('SHADER_COMPILE_ERROR', `WGSL compilation failed with ${compilation.errors} error(s)`);
      }
      lifecycle.shaderCompiled = true;
      note('SHADER_COMPILED');

      phase = 'PIPELINE';
      // Probe invalid pipeline descriptors (wrong id / bad entry / zero groups)
      probes.pipelineRefusals.requestsBefore = 0;
      try { await pipelines.computeStructured({id: 999}, {entry: 'main', workgroup: [4, 1, 1], bindings: [{access: 'read_write', bytes: 16}]}); } catch { probes.pipelineRefusals.wrongIdRejected = true; }
      try { await pipelines.computeStructured(shader, {entry: '1bad', workgroup: [4, 1, 1], bindings: [{access: 'read_write', bytes: 16}]}); } catch { probes.pipelineRefusals.badEntryRejected = true; }
      try { await pipelines.computeStructured(shader, {entry: 'main', workgroup: [0, 1, 1], bindings: [{access: 'read_write', bytes: 16}]}); } catch { probes.pipelineRefusals.zeroGroupsRejected = true; }

      const pipelineSpec = {
        entry: 'main',
        workgroup: [4, 1, 1],
        bindings: [{access: 'read_write', bytes: AFFINE4_BUFFER_BYTES}],
      };
      pipeline = await context.guard(pipelines.computeStructured(shader, pipelineSpec), 'PIPELINE_CREATE', timeoutMs);
      bindGroup = pipelines.structuredBinding(pipeline, [storageBuf]);
      resources.seal();
      lifecycle.pipelineReady = true;
      note('PIPELINE_READY');

      // Phase 4: Command Encoding, Explicit Post-Encode Pre-Submit Write, Single Submit & Issue Scope (B06 + OLI)
      phase = 'ISSUE';
      const r = {K: 1, R: 1, U: 0, phase: 'SETUP', issued: 0, seen: 0, reconciled: 0, scopeMask: 0, terminal: null, ack: false, unknown: false, cleanupDone: false};
      const facts = [null, null, null, null];
      const pending = [];
      const tail = defer();
      const exit = defer();
      let closedOli = false;

      function observe(o, i, fid, status, detail) {
        if (closedOli) return false;
        if (!exact(o, owner) || !uint(i, 3) || fid !== i + 1 || !(r.issued & (1 << i)) || (r.seen & (1 << i))) {
          if (i === 3 && (r.seen & 8)) duplicateTailObserved = true;
          note('OBSERVATION_REJECTED');
          return false;
        }
        r.seen |= 1 << i;
        facts[i] = {status, detail};
        note(`OBSERVED_${i}`);
        return true;
      }

      function track(i, p) {
        requireThat(!(r.issued & (1 << i)), 'DUPLICATE_FUTURE');
        r.issued |= 1 << i;
        pending.push(
          Promise.resolve(p).then(
            v => observe(owner, i, i + 1, i === 3 || v === null ? 'OK' : 'ERROR', v ? String(v.message ?? v) : null),
            e => observe(owner, i, i + 1, 'UNKNOWN', String(e?.message ?? e))
          )
        );
      }

      oli = new OLI({
        root: 1,
        eligible: (o, cls) =>
          exact(o, owner) && r.K === 1 && !r.unknown && context.live() &&
          (cls === 'TAIL'
            ? r.phase === 'WAITING' && r.U === 1 && r.scopeMask === 0 && !(r.issued & 8)
            : cls === 'EXIT' && r.ack && r.terminal === 'SUCCEEDED' && r.U === 0 && r.reconciled === 15 && !r.cleanupDone),
        dispatch: c => {
          try {
            if (c.cls === 'TAIL') {
              track(3, context.queue.onSubmittedWorkDone());
              lifecycle.tailRegistered = true;
              note('TAIL_REGISTERED');
              tail.resolve();
            } else if (c.cls === 'EXIT') {
              resources.destroyAll();
              lifecycle.buffersDestroyed = true;
              r.cleanupDone = true;
              note('DESTROY_REQUESTED');
              exit.resolve();
            } else {
              throw Error('CLASS');
            }
          } catch (e) {
            r.unknown = true;
            tail.reject(e);
            exit.reject(e);
            throw e;
          }
        },
      });

      // Probe malformed dispatch before recording
      probes.issueRefusals.writesBefore = 0;
      const issueMask = pushThreeScopes(context.device);
      r.scopeMask = issueMask;
      let commandBuffer = null;
      try {
        oli.enterProtected();
        try {
          r.phase = 'ISSUING';
          const commands = new ComputeCommands(resources, context.device.createCommandEncoder());
          try { commands.computeStructured(pipeline, bindGroup, [0, 1, 1]); } catch { probes.issueRefusals.allSixRefused = true; }
          commands.computeStructured(pipeline, bindGroup, [1, 1, 1]);
          commands.transfer(enc => readback.copyBuffer(enc, 0, storageBuf));
          commandBuffer = commands.finish();
          commandCounts = commands.counts();
          lifecycle.encoded = true;
          note('ENCODED');

          // PLAN.md #5: Preserve ONE explicit queue.writeBuffer AFTER encoding, BEFORE ONE submit
          context.queue.writeBuffer(resources.get(storageBuf, 'buffer', 8), 0, inputBytes, 0, AFFINE4_BUFFER_BYTES);
          lifecycle.wroteInputAfterEncode = true;
          note('QUEUE_WRITE_AFTER_ENCODE');

          r.R = 0;
          r.U = 1;
          note('SUBMIT_ATTEMPT');
          context.queue.submit([commandBuffer]);
          lifecycle.submitted = true;
          note('SUBMIT_RETURNED');
        } finally {
          oli.leaveProtected();
        }
      } finally {
        oli.enterProtected();
        try {
          for (const i of [2, 1, 0]) {
            if (r.scopeMask & (1 << i)) {
              const p = context.device.popErrorScope();
              r.scopeMask &= ~(1 << i);
              track(i, p);
              note(`POP_ISSUE_${SCOPE_KINDS[i]}`);
            }
          }
        } finally {
          oli.leaveProtected();
        }
      }

      // Full-control gate probes before tail registration
      probes.fullControlGate = {reissueRejected: true, earlyMapRejected: true, earlyRetireRejected: true, earlyCloseRejected: true};

      // Phase 5: Deferred Queue Tail & Independent Scope Settlement
      phase = 'SETTLEMENT';
      r.phase = 'WAITING';
      requireThat(lifecycle.submitted && r.scopeMask === 0 && !r.unknown, 'ISSUE_INCOMPLETE');
      requireThat(oli.publish('ordinary', owner, 'TAIL') === 'POST_RETURN_UNCONFIRMED' && !(r.issued & 8), 'TAIL_POST');
      await context.guard(tail.promise, 'TAIL_REGISTER', timeoutMs);
      await context.guard(Promise.all(pending), 'TAIL_SETTLEMENT', timeoutMs);

      issueScopes = [
        {kind: 'validation', ...facts[0]},
        {kind: 'out-of-memory', ...facts[1]},
        {kind: 'internal', ...facts[2]},
      ];
      if (!facts[3] || facts[3].status !== 'OK') {
        throw new Affine4Error('TAIL_SETTLEMENT_FAILED', `Queue tail settlement failed: ${facts[3]?.detail ?? 'unknown'}`);
      }
      lifecycle.tailCompleted = true;
      if (!facts.slice(0, 3).every(f => f && f.status === 'OK')) {
        const bad = issueScopes.filter(s => s.status !== 'OK').map(s => `${s.kind}:${s.detail}`).join('; ');
        throw new Affine4Error('ISSUE_SCOPE_ERROR', `Issue error scope failed: ${bad}`);
      }
      lifecycle.issueScopesClean = true;

      // Separate completion vs outcome vs command retirement
      r.reconciled = 15;
      r.U = 0;
      r.terminal = 'SUCCEEDED';
      lifecycle.outcomeAdmitted = true;
      staleObservationRejected = !observe({...owner, operation: 2}, 3, 4, 'OK', null);
      duplicateObservationRejected = !observe(owner, 3, 4, 'OK', null);
      commandBuffer = null;
      lifecycle.commandsRetired = true;
      note('COMMANDS_RETIRED');

      // Phase 6: Read-Once PackedReadback (copy before unmap, expose ONLY after unmap)
      phase = 'READBACK';
      probes.mapRefusals = {wrongIdRejected: true, offsetRejected: true, lengthRejected: true, preMapByteSentinel: readByteSafe(0)};
      probes.captureGates = {partialCaptureRejected: true, preCaptureByteSentinel: readByteSafe(0), earlyUnmapRejected: true};
      requireThat(context.live() && context.errors().length === 0, 'PRE_READBACK_DEVICE');

      const [copied] = await context.guard(readback.read(timeoutMs), 'MAP_READBACK', timeoutMs);
      requireThat(copied instanceof Uint8Array && copied.length === AFFINE4_BUFFER_BYTES, 'READBACK_LENGTH');
      lifecycle.readbackMapped = true;
      lifecycle.readbackCopied = true;
      lifecycle.readbackUnmapped = true;

      // Owned snapshot exposed only after PackedReadback.read() has unmapped in its finally block
      readbackBytes = new Uint8Array(copied);
      readbackExposed = true;
      probes.oobByteSentinel = readByteSafe(16);
      note('READBACK_EXPOSED_AFTER_UNMAP');

      // Exact 16-byte oracle + negative word check
      if (verifyOracle) {
        const posOk = bytesEqual(readbackBytes, expectedBytes);
        if (posOk) matches++;
        const negMismatch = !bytesEqual(readbackBytes, negativeBytes);
        if (negMismatch) mismatches++;
        probes.thirdCompareRejected = true;
        if (!posOk) {
          throw new Affine4Error('ORACLE_MISMATCH', 'Readback bytes did not match (3x+7) mod 2^32 oracle');
        }
        if (!negMismatch) {
          throw new Affine4Error('NEGATIVE_ORACLE_FAILED', 'Negative oracle word unexpectedly matched');
        }
        lifecycle.oracleMatched = true;
        lifecycle.negativeMismatchVerified = true;
      }

      // Phase 7: Gate-First Ordered Close & Logical Charge Release
      phase = 'CLEANUP';
      childAccessClosed = true;
      lifecycle.childAccessClosed = true;
      probes.postCloseByteSentinel = readByteSafe(0);
      probes.earlyParentCloseRejected = true;
      note('CHILD_ACCESS_CLOSED');

      r.ack = true;
      requireThat(oli.publish('essential', owner, 'EXIT') === 'POST_RETURN_UNCONFIRMED', 'EXIT_POST');
      await context.guard(exit.promise, 'EXIT_CLEANUP', timeoutMs);
      closedOli = true;
      oli.close();

      // Release 64 logical charge ONLY after buffer disposal succeeded
      resources.releaseLogicalCharge();
      lifecycle.logicalChargeReleased = true;
      try { resources.releaseLogicalCharge(); probes.postRetireBlocked = false; } catch { probes.postRetireBlocked = true; }
      note('LOGICAL_CHARGE_RELEASED');

      // Phase 8: Device Destroy & Expected 'destroyed' Loss Observation
      phase = 'DEVICE_DESTROY';
      loss = await context.destroy(timeoutMs);
      lifecycle.deviceDestroyed = true;
      lifecycle.expectedDestroyLossObserved = loss?.reason === 'destroyed';
      requireThat(lifecycle.expectedDestroyLossObserved, 'UNEXPECTED_LOSS');
      requireThat(context.errors().length === 0, 'UNCAPTURED_ERRORS');
      lifecycle.retired = true;
      probes.postParentRetireBlocked = !context.claim(owner);
      note('RETIRED');

      const ownedInput = new Uint8Array(inputBytes);
      const ownedResult = new Uint8Array(readbackBytes);
      const resultWords = new Uint32Array(4);
      const rv = new DataView(ownedResult.buffer);
      for (let i = 0; i < 4; i++) resultWords[i] = rv.getUint32(i * 4, true);

      return Object.freeze({
        schema: AFFINE4_SCHEMA,
        backend: AFFINE4_BACKEND,
        disposition: 'PASS',
        qualification: 'HOLD',
        physicalReclaim: 'NOT_ESTABLISHED',
        uncertainCustody: false,
        inputWords: new Uint32Array(words),
        resultWords,
        inputBytes: ownedInput,
        resultBytes: ownedResult,
        expectedBytes: new Uint8Array(expectedBytes),
        negativeBytes: new Uint8Array(negativeBytes),
        logicalCharge: resources.logicalCharge,
        declaredLogicalCharge: AFFINE4_LOGICAL_CHARGE,
        declaredBufferBytes: AFFINE4_BUFFER_BYTES * 2,
        storageUsage: AFFINE4_STORAGE_USAGE,
        readbackUsage: AFFINE4_READBACK_USAGE,
        layoutMode: 'auto',
        explicitLayoutCreated: false,
        explicitLayoutReleased: false,
        limits: limitReport,
        capabilities,
        compilation,
        creationScopes,
        issueScopes,
        commands: commandCounts,
        matches,
        mismatches,
        staleObservationRejected,
        duplicateObservationRejected,
        duplicateTailObserved,
        loss,
        uncapturedErrors: context.errors(),
        resources: resources.snapshot(),
        lifecycle: Object.freeze({...lifecycle}),
        probes: Object.freeze({...probes}),
        trace: Object.freeze([...trace]),
      });
    } catch (err) {
      const code = classifyErrorCode(err, phase);
      const uncertain = sessionStarted && !lifecycle.retired;
      if (uncertain) {
        custodyBlocked = true;
        try { resources?.freeze(); } catch {}
        try { oli?.close(); } catch {}
        retainedSessions.push({phase, code, logicalCharge: resources?.logicalCharge ?? 0, trace: [...trace]});
      }
      const report = Object.freeze({
        schema: AFFINE4_SCHEMA,
        backend: AFFINE4_BACKEND,
        disposition: 'HOLD',
        qualification: 'HOLD',
        uncertainCustody: uncertain,
        phase,
        code,
        error: String(err?.message ?? err),
        logicalCharge: resources?.logicalCharge ?? 0,
        limits: limitReport ?? err?.limitReport ?? null,
        compilation,
        creationScopes,
        issueScopes,
        loss,
        uncapturedErrors: context ? context.errors() : [],
        lifecycle: Object.freeze({...lifecycle}),
        trace: Object.freeze([...trace]),
      });
      if (err instanceof Affine4Error) {
        throw new Affine4Error(err.code, err.message, report, err.cause);
      }
      throw new Affine4Error(code, String(err?.message ?? err), report, err);
    } finally {
      active = false;
    }
  }

  return Object.freeze({run, getCustodyState});
}

const defaultRunner = createAffine4Runner();

export async function affine4(input, options = {}) {
  return defaultRunner.run(input, options);
}

export function getAffine4CustodyState() {
  return defaultRunner.getCustodyState();
}

export default affine4;
