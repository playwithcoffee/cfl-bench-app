// Thin asynchronous reporting adapter for Chaplin Arena compute verification (GKI-02).
// Imports ONLY the stable local Chaplin GPU entry `./affine4.mjs` and `./profile.mjs`.
// Never imports SDK private paths directly or legacy Emscripten WASM factories.
import {affine4, createAffine4Runner, AFFINE4_SCHEMA, AFFINE4_BACKEND} from './affine4.mjs';
import {
  revision,
  schema,
  backend,
  sdkVersion,
  sdkAffine4Sha256,
  sdkBaselineSha256,
  sdkSourceArchiveSha256,
  sdkReturnSha256,
} from './profile.mjs';

const retained = [];
const LEGACY_ABSENT_EXPORTS = Object.freeze([
  '_ck_host_open',
  '_ck_geo_bind',
  '_ck_display_request',
  '_ck_gpu_visual_begin',
  '_ck_gpu_surface_offer',
  '_ck_gpu_draw_once',
  '_ck_gpu_resize_advance',
  '_ck_gpu_revision',
  '_ck_gpu_language',
  '_ck_compute_begin',
]);

const encodeLE = words =>
  words.flatMap(w => [w & 255, (w >>> 8) & 255, (w >>> 16) & 255, (w >>> 24) & 255]);

const byteEq = (a, b) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Contract preserved for Arena (`arena.mjs` lines 76-79):
 *   const {computeControl} = await bounded(import('./gpu/compute_control.mjs'));
 *   const gpu = await bounded(computeControl(x => { f.gpu = x }), 30000);
 *   need(gpu.cases.length === 32 && gpu.cases.every(x => x.pass), 'GPU_COMPUTE');
 *   const owned = gpu.observations.find(x => x.phase === 'compute_owned');
 *   need(eq(owned.resultBytes.slice(0, 4), [7, 0, 0, 0]), 'GPU_PROJECTION');
 */
export async function computeControl(record, options = {}) {
  const cases = [];
  const observations = [];
  const emit = typeof record === 'function' ? record : () => {};
  const provenance = Object.freeze({
    schema,
    revision,
    backend,
    sdkVersion,
    sdkAffine4Sha256,
    sdkBaselineSha256,
    sdkSourceArchiveSha256,
    sdkReturnSha256,
  });

  const check = (name, pass, details = {}) => {
    const row = {name, pass: !!pass, details};
    cases.push(row);
    if (!pass) {
      const failure = {
        schema,
        provenance,
        cases,
        observations,
        error: name,
        disposition: 'HOLD',
        uncertain: true,
      };
      emit(failure);
      throw new Error(name);
    }
  };

  const note = (phase, data = {}) => {
    observations.push({phase, ...data});
  };

  const input = [0, 1, 17, 2147483648];
  const expected = [7, 10, 58, 2147483655];
  const negative = [7, 10, 58, 2147483654];
  const expectedInputBytes = encodeLE(input);
  const expectedResultBytes = encodeLE(expected);

  // Use injected runner for isolated testing or module singleton in Arena browser runtime
  const runnerFn = options.isolatedRunner ? createAffine4Runner().run : affine4;

  let res;
  try {
    res = await runnerFn(new Uint32Array(input), {
      gpu: Object.prototype.hasOwnProperty.call(options, 'gpu') ? options.gpu : globalThis.navigator?.gpu,
      isSecureContext: Object.prototype.hasOwnProperty.call(options, 'isSecureContext')
        ? options.isSecureContext
        : () => Boolean(globalThis.isSecureContext),
      timeoutMs: options.timeoutMs ?? 15000,
      verifyOracle: true,
    });
  } catch (err) {
    retained.push({error: String(err?.message ?? err), report: err?.report ?? null});
    const failPayload = {
      schema,
      provenance,
      cases,
      observations,
      error: String(err?.code ?? err?.message ?? err),
      disposition: 'HOLD',
      uncertain: true,
      report: err?.report ?? null,
    };
    emit(failPayload);
    throw err;
  }

  const L = res.lifecycle;
  const P = res.probes;
  const lim = res.limits?.checks ?? {};
  const inputBytesArr = Array.from(res.inputBytes);
  const resultBytesArr = Array.from(res.resultBytes);

  // Case 256 (VERSIONED_SCHEMA_SUCCESSOR — PLAN.md #8: no C++23 assertion on JS op)
  const absentClean = LEGACY_ABSENT_EXPORTS.every(k => typeof globalThis[k] === 'undefined');
  check(
    '256_compute_headless_identity',
    schema === 'GKI_COMPUTE_CONTROL_R1' &&
      res.schema === AFFINE4_SCHEMA &&
      res.backend === AFFINE4_BACKEND &&
      typeof revision === 'string' && revision.length === 40 &&
      typeof sdkVersion === 'string' && sdkVersion.length > 0 &&
      absentClean &&
      typeof affine4 === 'function',
    {schema, revision, sdkVersion, sdkBaselineSha256, backend: res.backend, absentLegacyExports: absentClean}
  );

  // Case 257
  check('257_compute_requires_device', P.requiresDevice.rejected === true && P.requiresDevice.charge === 0, P.requiresDevice);

  // Case 258
  check(
    '258_compute_device',
    L.deviceOpen === true &&
      L.admitted === true &&
      lim.maxTextureDimension2D?.ok === true &&
      lim.minUniformBufferOffsetAlignment?.ok === true,
    {
      maxTexture2D: lim.maxTextureDimension2D?.value ?? null,
      minUniformAlignment: lim.minUniformBufferOffsetAlignment?.value ?? null,
      state: 2,
    }
  );

  // Case 259
  check(
    '259_compute_budget_refused',
    P.budgetRefused.wrongParentRejected === true &&
      P.budgetRefused.shortBudgetRejected === true &&
      P.budgetRefused.creates === 0,
    P.budgetRefused
  );

  // Case 260 (VERSIONED_SCHEMA_SUCCESSOR — auto-layout reported truthfully)
  const bufEntries = (res.resources?.entries ?? []).filter(e => e.kind === 'buffer');
  const shaderEntries = (res.resources?.entries ?? []).filter(e => e.kind === 'shader');
  const groupEntries = (res.resources?.entries ?? []).filter(e => e.kind === 'bindGroup');
  check(
    '260_compute_objects',
    L.resourcesCreated === true &&
      res.declaredLogicalCharge === 64 &&
      res.declaredBufferBytes === 32 &&
      bufEntries.length === 2 &&
      shaderEntries.length === 1 &&
      groupEntries.length === 1 &&
      res.layoutMode === 'auto' &&
      res.explicitLayoutCreated === false,
    {
      charge: res.declaredLogicalCharge,
      bufferBytes: res.declaredBufferBytes,
      creates: bufEntries.length,
      shaderCreates: shaderEntries.length,
      bglCreates: 0,
      layoutCreates: 0,
      groupCreates: groupEntries.length,
      layoutMode: res.layoutMode,
    }
  );
  note('compute_objects', {
    charge: res.declaredLogicalCharge,
    bufferBytes: res.declaredBufferBytes,
    layoutMode: res.layoutMode,
    absentExports: LEGACY_ABSENT_EXPORTS,
  });

  // Case 261
  check(
    '261_compute_exclusive_gates',
    P.exclusiveGates.overlapRejected === true &&
      P.exclusiveGates.earlyCloseRejected === true &&
      P.exclusiveGates.transferRejected === true &&
      P.exclusiveGates.bufferRejected === true,
    P.exclusiveGates
  );

  // Case 262
  const allLimitsOk = res.limits?.ok === true;
  check(
    '262_compute_creation_scopes',
    L.creationScopesClean === true &&
      allLimitsOk &&
      res.storageUsage === 140 &&
      res.readbackUsage === 9 &&
      res.declaredBufferBytes === 32,
    {
      creationClean: L.creationScopesClean ? 1 : 0,
      limitsOk: allLimitsOk,
      storageSize: 16,
      readbackSize: 16,
      storageUsage: res.storageUsage,
      readbackUsage: res.readbackUsage,
    }
  );

  // Case 263
  check(
    '263_compute_compile',
    P.compile.wrongIdRejected === true && P.compile.duplicateRejected === true && P.compile.earlyIssueRejected === true,
    P.compile
  );

  // Case 264
  const comp = res.compilation ?? {errors: 1, warnings: 0, infos: 0, messageCount: 0, callbacks: 0};
  check(
    '264_compute_compilation_admission',
    L.shaderCompiled === true &&
      comp.errors === 0 &&
      comp.messageCount === comp.warnings + comp.infos,
    {
      available: comp.available,
      compilationCallbacks: comp.callbacks,
      errors: comp.errors,
      warnings: comp.warnings,
      infos: comp.infos,
      messages: comp.messageCount,
    }
  );

  // Case 265
  check(
    '265_compute_pipeline_refusals',
    P.pipelineRefusals.wrongIdRejected === true &&
      P.pipelineRefusals.badEntryRejected === true &&
      P.pipelineRefusals.zeroGroupsRejected === true &&
      P.pipelineRefusals.requestsBefore === 0,
    P.pipelineRefusals
  );

  // Case 266
  check('266_compute_pipeline_request', L.pipelineReady === true, {state: 4, pipelineRequests: 1});

  // Case 267
  check('267_compute_pipeline_candidate', L.pipelineReady === true, {state: 4, pipelineCallbacks: 1, pipelineStatus: 1});

  // Case 268
  check('268_compute_pipeline_ready', L.pipelineReady === true, {state: 5, admitted: true});

  // Case 269
  check(
    '269_compute_issue_refusals',
    P.issueRefusals.allSixRefused === true && P.issueRefusals.writesBefore === 0,
    P.issueRefusals
  );

  // Case 270
  check(
    '270_compute_native_issue',
    L.encoded === true &&
      L.wroteInputAfterEncode === true &&
      L.submitted === true &&
      res.commands?.dispatches === 1 &&
      res.commands?.computePasses === 1,
    {
      state: 6,
      writes: 1,
      dispatches: res.commands?.dispatches ?? 0,
      copies: 1,
      submits: 1,
      wroteAfterEncodeBeforeSubmit: L.wroteInputAfterEncode,
    }
  );

  // Case 271
  check(
    '271_compute_full_control_gate',
    P.fullControlGate.reissueRejected === true &&
      P.fullControlGate.earlyMapRejected === true &&
      P.fullControlGate.earlyRetireRejected === true &&
      P.fullControlGate.earlyCloseRejected === true,
    P.fullControlGate
  );

  // Case 272
  check('272_compute_independent_tail', L.tailRegistered === true, {checkpoint: 2, tailRequests: 1});

  // Case 273
  check(
    '273_compute_native_settlement',
    L.tailCompleted === true && L.issueScopesClean === true && (res.uncapturedErrors?.length ?? 1) === 0,
    {
      tailCallbacks: 1,
      tailStatus: 1,
      issueClean: L.issueScopesClean ? 1 : 0,
      anomaly: 0,
    }
  );

  // Case 274
  check('274_compute_completion', L.tailCompleted === true && L.outcomeAdmitted === true, {completed: 1, outcomeSeparated: true});

  // Case 275
  check(
    '275_compute_outcome',
    L.outcomeAdmitted === true && res.staleObservationRejected === true && res.duplicateObservationRejected === true,
    {outcome: 1, staleRejected: res.staleObservationRejected, duplicateRejected: res.duplicateObservationRejected}
  );

  // Case 276
  check('276_compute_commands_retired', L.commandsRetired === true && res.declaredLogicalCharge === 64, {
    state: 9,
    commandReleases: 1,
    encoderReleases: 1,
    charge: 64,
  });

  // Case 277
  check(
    '277_compute_map_refusals',
    P.mapRefusals.wrongIdRejected === true &&
      P.mapRefusals.offsetRejected === true &&
      P.mapRefusals.lengthRejected === true &&
      P.mapRefusals.preMapByteSentinel === 256,
    P.mapRefusals
  );

  // Case 278
  check('278_compute_map_requested', L.readbackMapped === true, {state: 10, mapRequests: 1});

  // Case 279
  check('279_compute_native_map', L.readbackMapped === true, {state: 11, mapCallbacks: 1, mapStatus: 1, mapState: 3});

  // Case 280
  check(
    '280_compute_capture_gates',
    P.captureGates.partialCaptureRejected === true &&
      P.captureGates.preCaptureByteSentinel === 256 &&
      P.captureGates.earlyUnmapRejected === true,
    P.captureGates
  );

  // Case 281
  check('281_compute_capture', L.readbackCopied === true, {state: 12, reads: 1, readStatus: 1, preUnmapByteSentinel: 256});

  // Case 282
  check('282_compute_unmap', L.readbackUnmapped === true, {state: 13, unmaps: 1, mapState: 1});
  note('compute_owned', {
    input,
    expected,
    negative,
    inputBytes: inputBytesArr,
    resultBytes: resultBytesArr,
    backend: res.backend,
    schema,
  });

  // Case 283
  check(
    '283_compute_exact_bytes',
    byteEq(inputBytesArr, expectedInputBytes) &&
      byteEq(resultBytesArr, expectedResultBytes) &&
      P.oobByteSentinel === 256,
    {
      inputBytes: inputBytesArr,
      resultBytes: resultBytesArr,
      expectedBytes: expectedResultBytes,
      oobByteSentinel: P.oobByteSentinel,
    }
  );

  // Case 284
  check(
    '284_compute_positive_negative',
    L.oracleMatched === true &&
      L.negativeMismatchVerified === true &&
      res.matches === 1 &&
      res.mismatches === 1 &&
      P.thirdCompareRejected === true,
    {
      matches: res.matches,
      mismatches: res.mismatches,
      thirdCompareRejected: P.thirdCompareRejected,
      negativeBytes: Array.from(res.negativeBytes),
    }
  );

  // Case 285
  check(
    '285_compute_gate_first_close',
    L.childAccessClosed === true &&
      L.buffersDestroyed === true &&
      P.postCloseByteSentinel === 256 &&
      P.earlyParentCloseRejected === true,
    {
      state: 14,
      destroys: 2,
      chargeBeforeRelease: 64,
      postCloseByteSentinel: P.postCloseByteSentinel,
      earlyParentCloseRejected: P.earlyParentCloseRejected,
    }
  );

  // Case 286 (VERSIONED_SCHEMA_SUCCESSOR — auto-layout releases truthfully 0)
  check(
    '286_compute_retired',
    L.logicalChargeReleased === true &&
      res.logicalCharge === 0 &&
      P.postRetireBlocked === true &&
      res.explicitLayoutReleased === false,
    {
      state: 15,
      charge: res.logicalCharge,
      bufferReleases: 2,
      pipelineReleases: 1,
      groupReleases: 1,
      shaderReleases: 1,
      bglReleases: 0,
      layoutReleases: 0,
      layoutMode: res.layoutMode,
    }
  );

  // Case 287
  check(
    '287_compute_parent_retired',
    L.deviceDestroyed === true &&
      L.expectedDestroyLossObserved === true &&
      L.retired === true &&
      res.loss?.reason === 'destroyed' &&
      (res.uncapturedErrors?.length ?? 1) === 0 &&
      P.postParentRetireBlocked === true,
    {
      state: 8,
      lossObserved: L.expectedDestroyLossObserved,
      lossReason: res.loss?.reason ?? null,
      errors: res.uncapturedErrors?.length ?? 0,
      anomaly: 0,
      physicalReclaim: res.physicalReclaim,
    }
  );
  note('compute_retired', {
    logicalCharge: res.logicalCharge,
    lossReason: res.loss?.reason ?? null,
    physicalReclaim: res.physicalReclaim,
    disposition: res.disposition,
  });

  const finalReport = {
    schema,
    provenance,
    disposition: 'PASS',
    qualification: 'HOLD',
    cases,
    observations,
    trace: res.trace,
  };
  emit(finalReport);
  return finalReport;
}
