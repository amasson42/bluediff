// Sends a new version of the extension to the Chrome Web Store, and asks for its review. Google publishes it when it passes.
// The first version, the texts and the pictures can only be sent by hand: see docs/STORES.md.
//
//   node extension/store/chrome.mjs <zip file>
//
// Reads CHROME_SERVICE_ACCOUNT (the JSON key of a Google service account), CHROME_PUBLISHER_ID and CHROME_ITEM_ID.
// API: https://developer.chrome.com/docs/webstore/using-api

import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

const API = 'https://chromewebstore.googleapis.com';
const LOGIN = 'https://oauth2.googleapis.com/token';
const { CHROME_SERVICE_ACCOUNT, CHROME_PUBLISHER_ID, CHROME_ITEM_ID } = process.env;
const item = `v2/publishers/${CHROME_PUBLISHER_ID}/items/${CHROME_ITEM_ID}`;

async function ask(what, address, options) {
  const response = await fetch(address, options);
  const text = await response.text();
  if (!response.ok) throw new Error(`${what}: ${response.status} ${text}`);
  return JSON.parse(text || '{}');
}

/** A service account signs a short text with its key, and gets a token for one hour. */
async function login() {
  let account;
  try {
    account = JSON.parse(CHROME_SERVICE_ACCOUNT);
  } catch {
    // Without the reason, which would quote the key.
    throw new Error('CHROME_SERVICE_ACCOUNT is not the JSON file of a service account key.');
  }
  const now = Math.floor(Date.now() / 1000);
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const text = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: account.client_email, scope: 'https://www.googleapis.com/auth/chromewebstore', aud: LOGIN, iat: now, exp: now + 600 })}`;
  const assertion = `${text}.${createSign('RSA-SHA256').update(text).sign(account.private_key, 'base64url')}`;
  const { access_token } = await ask('Google refused the service account', LOGIN, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  return { Authorization: `Bearer ${access_token}` };
}

const file = await readFile(process.argv[2]);
const headers = await login();

const sent = await ask('The store refused the file', `${API}/upload/${item}:upload`, { method: 'POST', headers, body: file });
// The API guide and its reference do not write this state in the same way.
const working = (state) => /IN_PROGRESS$/.test(state ?? '');
let state = sent.uploadState;
for (let i = 0; working(state) && i < 60; i++) {
  await wait(5000);
  state = (await ask('The store does not say whether it has the file', `${API}/${item}:fetchStatus`, { headers })).lastAsyncUploadState;
}
if (state !== 'SUCCEEDED') throw new Error(`The store did not take the file: ${state} ${JSON.stringify(sent)}`);
console.log('The store has the file.');

const { state: review, warningInfo } = await ask('The store refused to publish', `${API}/${item}:publish`, { method: 'POST', headers });
for (const warning of warningInfo?.warnings ?? []) console.log(`::warning::${JSON.stringify(warning)}`);
console.log(`Sent for review: ${review}`);
