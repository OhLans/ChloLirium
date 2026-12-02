/** The gallery metadata and thumbnail encoder must agree about animated originals. */
export function isAnimatedApng(buffer) {
    return buffer.subarray(0, 200).includes('acTL');
}

export function isAnimatedWebP(buffer) {
    const header = buffer.subarray(0, 200);
    return header.includes('ANIM') || header.includes('ANMF');
}
