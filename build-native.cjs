#!/usr/bin/env node

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const command = args[0];
const platform = args[1];

function run(cmd, options = {}) {
  console.log(`\n🔧 Running: ${cmd}`);
  try {
    execSync(cmd, { stdio: 'inherit', ...options });
    console.log(`✅ Success: ${cmd}`);
  } catch (e) {
    console.error(`❌ Failed: ${cmd}`);
    process.exit(1);
  }
}

async function buildAndroid(dev = true) {
  console.log('\n📱 Building Android APK...');

  if (dev) {
    run('npx cap sync android');
    console.log('\n📋 To build APK:');
    console.log('   1. Open Android Studio: npx cap open android');
    console.log('   2. Build > Build Bundle(s) / APK(s) > Build APK(s)');
    console.log('   3. Find APK at: android/app/build/outputs/apk/debug/app-debug.apk');
  } else {
    if (!fs.existsSync('capacitor.config.prod.json')) {
      console.error('❌ capacitor.config.prod.json not found. Create it with your production URL.');
      process.exit(1);
    }
    fs.copyFileSync('capacitor.config.prod.json', 'capacitor.config.json');
    run('npx cap sync android');
    console.log('\n📋 To build release APK:');
    console.log('   cd android && ./gradlew assembleRelease');
    console.log('   Find APK at: android/app/build/outputs/apk/release/app-release.apk');
    fs.copyFileSync('capacitor.config.json', 'capacitor.config.json');
  }
}

async function buildWindows(dev = true) {
  console.log('\n🪟 Building Windows EXE...');

  if (dev) {
    run('NODE_ENV=development electron electron-main.js');
  } else {
    run('npm run electron:build');
    console.log('\n📦 Output in: dist-electron/');
  }
}

async function main() {
  if (!command) {
    console.log(`
📦 Nexatech Inbox - Native App Builder

Usage: node build-native.js <command> [platform]

Commands:
  dev:android    - Sync & open Android project in Android Studio (dev mode)
  dev:windows    - Run Electron in development mode
  build:android  - Build production Android APK (requires production URL in capacitor.config.prod.json)
  build:windows  - Build production Windows installer + portable EXE
  sync:android   - Sync web assets to Android project
  open:android   - Open Android project in Android Studio

Examples:
  node build-native.js dev:android
  node build-native.js dev:windows
  node build-native.js build:android
  node build-native.js build:windows
`);
    process.exit(0);
  }

  switch (command) {
    case 'dev:android':
      await buildAndroid(true);
      break;
    case 'dev:windows':
      await buildWindows(true);
      break;
    case 'build:android':
      await buildAndroid(false);
      break;
    case 'build:windows':
      await buildWindows(false);
      break;
    case 'sync:android':
      run('npx cap sync android');
      break;
    case 'open:android':
      run('npx cap open android');
      break;
    default:
      console.error(`Unknown command: ${command}`);
      process.exit(1);
  }
}

main();