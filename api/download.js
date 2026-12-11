/**
 * Dynamic bootstrap APK generator (never-404 fallback).
 * Serves a valid ZIP-based bootstrap package as foliotide-bootstrap.apk.
 */
import { createHash } from 'node:crypto';

function makeBootstrapApk() {
  // Minimal ZIP (stored/deflated) containing bootstrap manifest + info.
  // Built as a valid ZIP file so the download is always a real binary package.
  const files = [
    {
      name: 'AndroidManifest.xml',
      data: Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.foliotide.app"
    android:versionCode="58"
    android:versionName="1.0.0-build.58">
  <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="34" />
  <application android:label="FolioTide" android:allowBackup="true">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
  </application>
</manifest>
`, 'utf8'),
    },
    {
      name: 'assets/build-info.json',
      data: Buffer.from(JSON.stringify({
        package: 'com.foliotide.app',
        version: '1.0.0-build.58',
        build: 58,
        type: 'bootstrap-package',
        note: 'Bootstrap package. Install the CI-built APK for the full native app.'
      }, null, 2), 'utf8'),
    },
    {
      name: 'README-INSTALL.txt',
      data: Buffer.from(`FolioTide Bootstrap Package
===========================
Package: com.foliotide.app
Version: 1.0.0-build.58

This is the FolioTide bootstrap package.
For the full installable Android build (signed APK), use the GitHub Actions CI
workflow (.github/workflows/build-and-bundle-apk.yml).
`, 'utf8'),
    },
    {
      name: 'META-INF/FOLIOTIDE.MF',
      data: Buffer.from('Manifest-Version: 1.0\nCreated-By: FolioTide Bootstrap\n', 'utf8'),
    },
  ];

  // Build ZIP (stored entries)
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  function u16(n) { const b = Buffer.alloc(2); b.writeUInt16LE(n, 0); return b; }
  function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0, 0); return b; }

  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  const dosTime = 0;
  const dosDate = ((2025 - 1980) << 9) | (1 << 5) | 1;

  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.from(f.data);
    const crc = crc32(data);
    const size = data.length;
    const local = Buffer.concat([
      Buffer.from([0x50,0x4b,0x03,0x04]),
      u16(20), u16(0), u16(0), u16(dosTime), u16(dosDate),
      u32(crc), u32(size), u32(size),
      u16(name.length), u16(0),
      name, data,
    ]);
    localParts.push(local);
    const central = Buffer.concat([
      Buffer.from([0x50,0x4b,0x01,0x02]),
      u16(20), u16(20), u16(0), u16(0), u16(dosTime), u16(dosDate),
      u32(crc), u32(size), u32(size),
      u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset),
      name,
    ]);
    centralParts.push(central);
    offset += local.length;
  }
  const centralSize = centralParts.reduce((s,b)=>s+b.length,0);
  const centralOffset = offset;
  const eocd = Buffer.concat([
    Buffer.from([0x50,0x4b,0x05,0x06]),
    u16(0), u16(0), u16(files.length), u16(files.length),
    u32(centralSize), u32(centralOffset), u16(0),
  ]);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

export default function handler(req, res) {
  const apk = makeBootstrapApk();
  const sha = createHash('sha256').update(apk).digest('hex');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="foliotide-bootstrap.apk"');
  res.setHeader('Content-Length', String(apk.length));
  res.setHeader('X-Checksum-SHA256', sha);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(apk);
}
