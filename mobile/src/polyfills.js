// Minimal browser Buffer polyfill for server/adapters/* (base64 & utf8 conversions)
function uint8ToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

class MiniBuffer extends Uint8Array {
  toString(encoding = 'utf8') {
    const enc = String(encoding || 'utf8').toLowerCase();
    if (enc === 'base64') return uint8ToBase64(this);
    if (enc === 'hex') {
      return Array.from(this)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    return new TextDecoder('utf-8').decode(this);
  }

  static from(input, encoding = 'utf8') {
    if (input instanceof Uint8Array) {
      return new MiniBuffer(input);
    }
    if (input instanceof ArrayBuffer) {
      return new MiniBuffer(new Uint8Array(input));
    }
    if (Array.isArray(input)) {
      return new MiniBuffer(input);
    }
    const str = String(input ?? '');
    const enc = String(encoding || 'utf8').toLowerCase();
    if (enc === 'base64') {
      return new MiniBuffer(base64ToUint8(str));
    }
    return new MiniBuffer(new TextEncoder().encode(str));
  }

  static isBuffer(obj) {
    return obj instanceof MiniBuffer || obj instanceof Uint8Array;
  }
}

if (typeof globalThis.Buffer === 'undefined') {
  globalThis.Buffer = MiniBuffer;
}

export { MiniBuffer, uint8ToBase64, base64ToUint8 };
