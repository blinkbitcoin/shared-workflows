export const generateSecureRandom = async (n) => crypto.getRandomValues(new Uint8Array(n));
