// Чистые функции сборки установщика (проверяются тестами). Установщик делается встроенной в Windows программой
// IExpress: самораспаковывающийся .exe, который запускает install.cmd -> install.ps1 из распакованной папки.

export const INSTALLER_FILES = ["install.cmd", "install.ps1", "storego.tar.gz"] as const;

// Содержимое install.cmd: запуск мастера без профиля и с обходом политики скриптов (только для этого файла).
export function installCmd(ps1 = "install.ps1"): string {
  return ["@echo off", "chcp 65001 >nul", `powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0${ps1}"`, ""].join("\r\n");
}
export const INSTALL_CMD = installCmd();

// Автономный установщик: мастер install-offline.ps1 и один архив со всем (программа, node_modules, Node.js, PostgreSQL).
export const OFFLINE_FILES = ["install.cmd", "install-offline.ps1", "storego-full.tar.gz"] as const;

// Файл конфигурации IExpress (.sed). stageDir — папка с тремя файлами, target — куда положить готовый .exe.
export function sedText(stageDir: string, target: string, friendlyName = "StoreGo", files: readonly string[] = INSTALLER_FILES): string {
  const dir = stageDir.endsWith("\\") ? stageDir : stageDir + "\\";
  const lines = [
    "[Version]",
    "Class=IEXPRESS",
    "SEDVersion=3",
    "[Options]",
    "PackagePurpose=InstallApp",
    "ShowInstallProgramWindow=0",
    "HideExtractAnimation=1",
    "UseLongFileName=1",
    "InsideCompressed=0",
    "CAB_FixedSize=0",
    "CAB_ResvCodeSigning=0",
    "RebootMode=N",
    "InstallPrompt=%InstallPrompt%",
    "DisplayLicense=%DisplayLicense%",
    "FinishMessage=%FinishMessage%",
    "TargetName=%TargetName%",
    "FriendlyName=%FriendlyName%",
    "AppLaunched=%AppLaunched%",
    "PostInstallCmd=%PostInstallCmd%",
    "AdminQuietInstCmd=%AdminQuietInstCmd%",
    "UserQuietInstCmd=%UserQuietInstCmd%",
    "SourceFiles=SourceFiles",
    "[Strings]",
    "InstallPrompt=",
    "DisplayLicense=",
    "FinishMessage=",
    `TargetName=${target}`,
    `FriendlyName=${friendlyName}`,
    "AppLaunched=cmd /c install.cmd",
    "PostInstallCmd=<None>",
    "AdminQuietInstCmd=",
    "UserQuietInstCmd=",
    ...files.map((f, i) => `FILE${i}="${f}"`),
    "[SourceFiles]",
    `SourceFiles0=${dir}`,
    "[SourceFiles0]",
    ...files.map((_, i) => `%FILE${i}%=`),
    "",
  ];
  return lines.join("\r\n");
}

// Самый свежий релиз по имени storego-ГГГГММДД-ЧЧММСС.tar.gz.
export function latestRelease(names: string[]): string | null {
  const found = names.filter((n) => /^storego-\d{8}-\d{6}\.tar\.gz$/.test(n)).sort();
  return found.length ? found[found.length - 1]! : null;
}
