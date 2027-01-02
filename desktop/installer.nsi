; نصب‌کنندهٔ فارسی نسخهٔ آفلاین ویندوز (از release/win-unpacked ساخته می‌شود)
; ساخت:  makensis -DVERSION=2.0.0 installer.nsi      (لینوکس یا ویندوز؛ wine لازم نیست)
;
; اطلاعات مطب در پوشهٔ AppData کاربر است (نه پوشهٔ نصب)؛ نصب، به‌روزرسانی و حذف برنامه
; هیچ‌وقت به آن دست نمی‌زند.
Unicode true
SetCompressor /SOLID lzma
!include "MUI2.nsh"

!ifndef VERSION
  !define VERSION "2.0.0"
!endif
!define APPNAME "مطب زیبایی دکتر یاری"
!define EXE "Doctor Yari Clinic.exe"
; نصب‌کنندهٔ نسخه‌های قبلی (electron-builder) این فایل را در پوشهٔ نصب می‌گذاشت
!define OLD_UNINSTALLER "Uninstall Doctor Yari Clinic.exe"
!define UNINST_ROOT "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!define UNINST_KEY "${UNINST_ROOT}\DoctorYariClinicOffline"

Name "${APPNAME}"
OutFile "release\DoctorYariClinic-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Doctor Yari Clinic"
InstallDirRegKey HKCU "Software\DoctorYariClinicOffline" "InstallDir"
RequestExecutionLevel user
BrandingText "${APPNAME} — نسخهٔ ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "Doctor Yari Clinic"
VIAddVersionKey /LANG=1033 "FileDescription" "Doctor Yari Clinic Setup"
VIAddVersionKey /LANG=1033 "CompanyName" "Doctor Yari Clinic"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Doctor Yari Clinic"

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

Var OldDir

; نسخهٔ قبلی (۱.x) را پیدا می‌کند تا همان‌جا به‌روز شود و در «Apps & features» دوتا نشود
Function .onInit
  StrCpy $OldDir ""
  StrCpy $0 0
  loop:
    EnumRegKey $1 HKCU "${UNINST_ROOT}" $0
    StrCmp $1 "" fallback
    IntOp $0 $0 + 1
    ReadRegStr $2 HKCU "${UNINST_ROOT}\$1" "InstallLocation"
    StrCmp $2 "" loop
    IfFileExists "$2\${OLD_UNINSTALLER}" 0 loop
    StrCpy $OldDir $2
    Goto found
  fallback:
    IfFileExists "$LOCALAPPDATA\Programs\Doctor Yari Clinic\${OLD_UNINSTALLER}" 0 done
    StrCpy $OldDir "$LOCALAPPDATA\Programs\Doctor Yari Clinic"
  found:
    StrCpy $INSTDIR $OldDir
  done:
FunctionEnd

Section "Install"
  ; برنامهٔ باز فایل‌هایش را قفل می‌کند
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Sleep 800

  ; حذف بی‌صدای نسخهٔ قبلی (فقط فایل‌های برنامه؛ اطلاعات مطب در AppData می‌ماند)
  StrCmp $OldDir "" fresh
    DetailPrint "حذف نسخهٔ قبلی از $OldDir"
    ExecWait '"$OldDir\${OLD_UNINSTALLER}" /S /currentuser _?=$OldDir'
    Delete "$OldDir\${OLD_UNINSTALLER}"
  fresh:

  ; فایل‌های نسخهٔ قبلی همین نصب‌کننده (نه اطلاعات)
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /r "release\win-unpacked\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXE}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}.lnk" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "Software\DoctorYariClinicOffline" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APPNAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Sleep 800
  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}.lnk"
  ; فقط پوشهٔ برنامه؛ اطلاعات مطب (AppData) و پوشه‌های پشتیبان دست‌نخورده می‌مانند
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\DoctorYariClinicOffline"
SectionEnd
