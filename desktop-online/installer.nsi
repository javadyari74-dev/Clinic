; Installer for the Windows app of the online platform (built from release/win-unpacked).
; Build:  makensis -DVERSION=1.0.0 installer.nsi     (Linux or Windows; no wine needed)
Unicode true
SetCompressor /SOLID lzma
!include "MUI2.nsh"

!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!define APPNAME "مدیریت مطب زیبایی"
!define EXE "CosmeticDoctors.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CosmeticDoctors"

Name "${APPNAME}"
OutFile "release\CosmeticDoctors-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\CosmeticDoctors"
InstallDirRegKey HKCU "Software\CosmeticDoctors" "InstallDir"
RequestExecutionLevel user
BrandingText "cosmeticdoctors.ir"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "CosmeticDoctors"
VIAddVersionKey /LANG=1033 "FileDescription" "CosmeticDoctors Setup"
VIAddVersionKey /LANG=1033 "CompanyName" "cosmeticdoctors.ir"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "cosmeticdoctors.ir"

!define MUI_ICON "build\icon.ico"
!define MUI_UNICON "build\icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "اجرای ${APPNAME}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Farsi"

Section "Install"
  ; an open copy of the app would lock its files
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Sleep 500
  SetOutPath "$INSTDIR"
  File /r "release\win-unpacked\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXE}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}.lnk" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "Software\CosmeticDoctors" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "cosmeticdoctors.ir"
  WriteRegStr HKCU "${UNINST_KEY}" "URLInfoAbout" "https://cosmeticdoctors.ir"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Sleep 500
  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\CosmeticDoctors"
SectionEnd
