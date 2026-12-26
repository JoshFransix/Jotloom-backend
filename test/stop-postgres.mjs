export default async function stop() {
  await globalThis.postgres?.stop();
}
