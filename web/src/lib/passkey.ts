import { startAuthentication, startRegistration, browserSupportsWebAuthn, platformAuthenticatorIsAvailable } from '@simplewebauthn/browser';
import { api } from './api';

/** Connexion par Face ID, empreinte ou code de l'appareil (WebAuthn). Le visage et l'empreinte ne quittent jamais l'appareil. */
export async function passkeysAvailable() {
  try { return browserSupportsWebAuthn() && (await platformAuthenticatorIsAvailable()); } catch { return false; }
}

export function passkeyError(e: any) {
  if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') return 'Opération annulée ou refusée par l’appareil.';
  if (e?.name === 'InvalidStateError') return 'Cet appareil est déjà enregistré.';
  return e?.message || 'Opération impossible.';
}

const DEVICE_FLAG = 'uc-passkey-device';
/** Cet appareil a déjà une clé Face ID / empreinte : la page de connexion la propose d'elle-même. */
export const deviceHasPasskey = () => { try { return localStorage.getItem(DEVICE_FLAG) === '1'; } catch { return false; } };
const markDevice = (on: boolean) => { try { if (on) localStorage.setItem(DEVICE_FLAG, '1'); else localStorage.removeItem(DEVICE_FLAG); } catch { /* stockage indisponible */ } };
/** À appeler quand l'appareil ne reconnaît plus la clé (retirée, compte supprimé) : on cesse de la proposer automatiquement. */
export const forgetDevicePasskey = () => markDevice(false);

export async function loginWithPasskey() {
  const { challenge_id, options } = await api.post('/auth/passkeys/login/options');
  const response = await startAuthentication({ optionsJSON: options });
  const r = await api.post('/auth/passkeys/login/verify', { challenge_id, response });
  markDevice(true);
  return r;
}

export async function registerPasskey(name: string) {
  const { challenge_id, options } = await api.post('/auth/passkeys/register/options');
  const response = await startRegistration({ optionsJSON: options });
  const r = await api.post('/auth/passkeys/register/verify', { challenge_id, response, name });
  markDevice(true);
  return r;
}

/** Nom lisible de l'appareil courant, proposé à l'enregistrement. */
export function deviceName() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Appareil';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return `${os}${br ? ` · ${br}` : ''}`;
}
