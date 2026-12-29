import { Buffer } from 'buffer/index.js';
type Bytes = string | Uint8Array;
type Hash = {
    update: (data: Bytes) => Hash;
    digest: (encoding?: BufferEncoding) => Buffer | string;
};
export declare const constants: {
    RSA_PKCS1_OAEP_PADDING: number;
};
export declare const subtle: SubtleCrypto;
export { Buffer };
declare const _default: {
    randomBytes: (length: number) => Buffer;
    randomUUID: () => `${string}-${string}-${string}-${string}-${string}`;
    createHash: (name: string) => Hash;
    createHmac: (name: string, key: Bytes) => Hash;
    pbkdf2Sync: (password: Bytes, salt: Bytes, c: number, dkLen: number, name: string) => Buffer;
    getRandomValues: (into: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;
    subtle: SubtleCrypto;
    constants: {
        RSA_PKCS1_OAEP_PADDING: number;
    };
    Buffer: typeof Buffer;
};
export default _default;
