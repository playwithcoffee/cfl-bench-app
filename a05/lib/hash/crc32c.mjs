/**
 * CRC-32C Castagnoli (CF-FN-0023): reflected 0x82F63B78,
 * init and xorout 0xFFFFFFFF. Exact octets only, no checksum framing.
 * v0.1.1: 16-entry nibble lookup table (64 B) matching CFL M4.2.
 */
const NIBBLE_TABLE = /* @__PURE__ */ new Uint32Array([
    0x00000000, 0x105ec76f, 0x20bd8ede, 0x30e349b1,
    0x417b1dbc, 0x5125dad3, 0x61c69362, 0x7198540d,
    0x82f63b78, 0x92a8fc17, 0xa24bb5a6, 0xb21572c9,
    0xc38d26c4, 0xd3d3e1ab, 0xe330a81a, 0xf36e6f75,
]);
function advance(reg, bytes) {
    for (let i = 0; i < bytes.length; i++) {
        reg ^= bytes[i];
        reg = (reg >>> 4) ^ NIBBLE_TABLE[reg & 0x0f];
        reg = (reg >>> 4) ^ NIBBLE_TABLE[reg & 0x0f];
    }
    return reg >>> 0;
}
/** Finalized unsigned uint32 checksum of the supplied exact octets. */
export function crc32c(bytes) {
    if (!(bytes instanceof Uint8Array))
        return undefined;
    return (advance(0xffffffff, bytes) ^ 0xffffffff) >>> 0;
}
/**
 * Continue from a previously FINALIZED uint32 CRC-32C.
 * Undefined on non-uint32 checksum or non-Uint8Array input.
 */
export function crc32cAppend(previousFinalized, moreBytes) {
    if (!Number.isInteger(previousFinalized) ||
        previousFinalized < 0 ||
        previousFinalized > 0xffffffff ||
        !(moreBytes instanceof Uint8Array))
        return undefined;
    const raw = (previousFinalized ^ 0xffffffff) >>> 0;
    return (advance(raw, moreBytes) ^ 0xffffffff) >>> 0;
}
