export async function engine(lane, get, metrics) {
  const js = async () => (await import(await get('single.js'))).replayTurnJournal;
  async function wasm() {
    const [adapter, binary] = await Promise.all([get('bridge.js'),get('compact.wasm')]);
    const [{bind},{instance}] = await Promise.all([import(adapter),WebAssembly.instantiateStreaming(fetch(binary))]);
    return bind(instance,metrics).replay;
  }
  const first = lane==='wasm' ? await wasm() : await js();
  return {first, bulk:()=>lane==='hybrid'?wasm():first};
}
