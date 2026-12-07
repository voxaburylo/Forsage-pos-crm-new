/**
 * 07.12.2026: відкритий ключ підпису версій програми, що приходять із хмари (cloudRelease.ts).
 * Закритий ключ — лише на головному ПК (%LOCALAPPDATA%\Forsage\keys\release-signing-ed25519.pem, scripts/release-key.cjs).
 * Програма ставить із хмари ЛИШЕ версію, підписану ним: підмінений файл у сховищі чи чужий перелік не пройдуть.
 * Ed25519, SPKI DER у base64. Змінювати лише разом із ключем (publish-release.cjs звіряє їх перед публікацією).
 */
export const RELEASE_PUBLIC_KEY = 'MCowBQYDK2VwAyEAAe4DeCJKzTlxngRvAf/Cl3LvlRsMC6ESQoodI1r0brk='
