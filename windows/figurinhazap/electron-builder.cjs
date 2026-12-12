const ffprobe = require('@ffprobe-installer/ffprobe');
module.exports = {
  appId: 'com.mateusfrmacedo.figurinhazap.windows', productName: 'FigurinhaZap',
  directories: { output: 'dist', buildResources: 'assets' },
  files: ['desktop/**/*', 'src/**/*', 'assets/icon.png', 'package.json', '!node_modules/ffmpeg-static/ffmpeg.exe', '!node_modules/@ffprobe-installer/**/ffprobe.exe'],
  extraResources: [
    { from: require('ffmpeg-static'), to: 'bin/ffmpeg.exe' },
    { from: ffprobe.path, to: 'bin/ffprobe.exe' },
    { from: 'vendor/yt-dlp.exe', to: 'bin/yt-dlp.exe' },
    { from: 'vendor/THIRD_PARTY_LICENSES.txt', to: 'licenses/yt-dlp-LICENSES.txt' },
    { from: 'LICENSE', to: 'licenses/FigurinhaZap.LICENSE' },
    { from: 'assets/THIRD_PARTY_NOTICES.md', to: 'licenses/THIRD_PARTY_NOTICES.md' },
    { from: 'node_modules/ffmpeg-static/ffmpeg.LICENSE', to: 'licenses/FFmpeg.LICENSE' },
  ],
  win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: 'assets/icon.ico', signAndEditExecutable: true },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true, deleteAppDataOnUninstall: false, runAfterFinish: true },
  artifactName: 'FigurinhaZap-Setup-${version}.${ext}',
};
