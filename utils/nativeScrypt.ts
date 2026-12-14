export type ScryptOptions = { N: number; r: number; p: number; dkLen: number };

export function nativeScrypt(_password: string, _salt: Uint8Array, _options: ScryptOptions): Promise<Uint8Array | undefined> | undefined {
  return undefined;
}
