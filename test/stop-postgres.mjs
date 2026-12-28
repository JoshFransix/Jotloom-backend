export default async function stop() {
  globalThis.redis?.close();
  await globalThis.postgres?.stop();
}
