; CookieTools 自定义安装界面脚本
; 参考 electron-builder 默认 NSIS 模板（templates/nsis/installer.nsi）改写，
; 去掉 MUI 向导页，改为单窗口样式：品牌图 + 立即安装按钮 + 自定义安装折叠区。

Unicode true
ManifestDPIAware true
RequestExecutionLevel user

Var pageDialog
Var DpiPct
Var assetsExtracted
Var autoInstall
Var installReady
Var dirCustomized
Var customShown
Var ClientW
Var ClientH
Var toggleY
Var checkY
Var editY
Var labelY
Var panelX
Var fontUI
Var fontUIBold
Var fontLink
Var fontVersion
Var fontGlyph
Var dragActive
Var dragOffX
Var dragOffY
Var brandX
Var brandY
Var hBrand
Var hInstallBtn
Var hToggle
Var hDirLabel
Var hDirEdit
Var hDirBrowse
Var hAllUsers
Var hFinishBrand
Var hFinishBtn
Var hFinishClose
Var appExe
Var launchLink
Var keepShortcuts

Var newStartMenuLink
Var oldStartMenuLink
Var newDesktopLink
Var oldDesktopLink
Var oldShortcutName
Var oldMenuDirectory

!include "common.nsh"
!include "MUI2.nsh"
!include "multiUser.nsh"
; 自定义卸载器的“应用是否在运行”检查：改用 nsProcess，避免同一脚本内同时编译安装/卸载段时
; electron-builder 默认 CHECK_APP_RUNNING 宏对 BUILD_UNINSTALLER 的编译期分支冲突。
!macro customCheckAppRunning
  !insertmacro nsProcess::FindProcess "${APP_EXECUTABLE_FILENAME}" $R0
  ${If} $R0 == 0
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK doKillRunningApp
    Quit
    doKillRunningApp:
    !insertmacro nsProcess::KillProcess "${APP_EXECUTABLE_FILENAME}" $R0
    Sleep 500
  ${EndIf}
!macroend

!include "allowOnlyOneInstallerInstance.nsh"
!include "installUtil.nsh"
!include "installer.nsh"
!include "nsDialogs.nsh"

!define /ifndef STM_SETIMAGE 0x0172
!define /ifndef PBM_SETBARCOLOR 0x0409
!define /ifndef PBM_SETBKCOLOR 0x0401


BrandingText ""


; 将 96dpi 下的逻辑像素换算为当前 DPI 下的像素
!macro SPX out val
  IntOp ${out} ${val} * $DpiPct
  IntOp ${out} ${out} / 100
!macroend

!macro EMBED_ASSETS pct
  File /oname=$PLUGINSDIR\brand-${pct}.bmp "${PROJECT_DIR}\build\installer-assets\brand-${pct}.bmp"
  File /oname=$PLUGINSDIR\btn-${pct}.bmp "${PROJECT_DIR}\build\installer-assets\btn-${pct}.bmp"
  File /oname=$PLUGINSDIR\btn-finish-${pct}.bmp "${PROJECT_DIR}\build\installer-assets\btn-finish-${pct}.bmp"
!macroend

!include "${PROJECT_DIR}\build\installer-assets\layout.nsi"

; 在 brand 图片的胶囊区域内动态绘制版本号（避免把版本号烘焙进图片）
!macro CreateVersionBadge
  CreateFont $fontVersion "Segoe UI" "9" "700"
  !insertmacro SPX $0 ${BRAND_PILL_X}
  !insertmacro SPX $1 ${BRAND_PILL_Y}
  IntOp $0 $brandX + $0
  IntOp $1 $brandY + $1
  !insertmacro SPX $2 ${BRAND_PILL_W}
  !insertmacro SPX $3 ${BRAND_PILL_H}
  !insertmacro SPX $4 5
  IntOp $0 $0 + $4
  IntOp $1 $1 + $4
  IntOp $2 $2 - $4
  IntOp $2 $2 - $4
  IntOp $3 $3 - $4
  IntOp $3 $3 - $4
  ${NSD_CreateLabel} $0 $1 $2 $3 "${VERSION}"
  Pop $R9
  ${NSD_AddStyle} $R9 0x1
  SendMessage $R9 ${WM_SETFONT} $fontVersion 1
  SetCtlColors $R9 0x63554B 0xF3F1F0
  ; 确保版本号位于品牌位图之上
  System::Call 'user32::SetWindowPos(p $R9, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
!macroend

!macro initMultiUser
  !ifdef INSTALL_MODE_PER_ALL_USERS
    !insertmacro setInstallModePerAllUsers
  !else
    ${If} ${UAC_IsInnerInstance}
    ${AndIfNot} ${UAC_IsAdmin}
      SetErrorLevel 0x666666
      Quit
    ${EndIf}

    !ifndef MULTIUSER_INIT_TEXT_ADMINREQUIRED
      !define MULTIUSER_INIT_TEXT_ADMINREQUIRED "$(^Caption) requires administrator privileges."
    !endif

    !ifndef MULTIUSER_INIT_TEXT_POWERREQUIRED
      !define MULTIUSER_INIT_TEXT_POWERREQUIRED "$(^Caption) requires at least Power User privileges."
    !endif

    !ifndef MULTIUSER_INIT_TEXT_ALLUSERSNOTPOSSIBLE
      !define MULTIUSER_INIT_TEXT_ALLUSERSNOTPOSSIBLE "Your user account does not have sufficient privileges to install $(^Name) for all users of this computer."
    !endif

    StrCpy $hasPerMachineInstallation "0"
    StrCpy $hasPerUserInstallation "0"

    ReadRegStr $perMachineInstallationFolder HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $perMachineInstallationFolder != ""
      StrCpy $hasPerMachineInstallation "1"
    ${endif}

    ReadRegStr $perUserInstallationFolder HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $perUserInstallationFolder != ""
      StrCpy $hasPerUserInstallation "1"
    ${endif}

    ${GetParameters} $R0
    ${GetOptions} $R0 "/allusers" $R1
    ${IfNot} ${Errors}
      StrCpy $hasPerMachineInstallation "1"
      StrCpy $hasPerUserInstallation "0"
    ${EndIf}

    ${GetOptions} $R0 "/currentuser" $R1
    ${IfNot} ${Errors}
      StrCpy $hasPerMachineInstallation "0"
      StrCpy $hasPerUserInstallation "1"
    ${EndIf}

    ${if} $hasPerUserInstallation == "1"
    ${andif} $hasPerMachineInstallation == "0"
      !insertmacro setInstallModePerUser
    ${elseif} $hasPerUserInstallation == "0"
      ${andif} $hasPerMachineInstallation == "1"
      !insertmacro setInstallModePerAllUsers
    ${else}
      !ifdef INSTALL_MODE_PER_ALL_USERS
        !insertmacro setInstallModePerAllUsers
      !else
        !ifdef INSTALL_MODE_PER_ALL_USERS_DEFAULT
          !insertmacro setInstallModePerAllUsers
        !else
          !insertmacro setInstallModePerUser
        !endif
      !endif
    ${endif}
  !endif
!macroend

; ============ 页面定义 ============

Page custom WelcomeCreate WelcomeLeave

PageEx instfiles
  PageCallbacks InstPre InstShow InstLeave
  Caption " "
PageExEnd

Page custom FinishCreate FinishLeave

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro addLangs

; ============ 工具函数 ============

Function CheckRunningApp
  !insertmacro nsProcess::FindProcess "${APP_EXECUTABLE_FILENAME}" $R0
  ${If} $R0 == 0
    ${If} ${isUpdated}
      Sleep 800
      !insertmacro nsProcess::KillProcess "${APP_EXECUTABLE_FILENAME}" $R0
      Sleep 500
    ${Else}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK doKill
      Quit
      doKill:
      !insertmacro nsProcess::KillProcess "${APP_EXECUTABLE_FILENAME}" $R0
      Sleep 500
    ${EndIf}
  ${EndIf}
FunctionEnd

Function ComputeDpi
  System::Call 'user32::GetDC(p 0)p.r1'
  System::Call 'gdi32::GetDeviceCaps(p $1, i 88)i.r2'
  System::Call 'user32::ReleaseDC(p 0, p $1)'
  IntOp $0 $2 - 96
  IntOp $0 $0 + 12
  IntOp $0 $0 / 24
  IntOp $0 $0 * 25
  IntOp $0 $0 + 100
  ${If} $0 < 100
    StrCpy $0 100
  ${EndIf}
  ${If} $0 > 300
    StrCpy $0 300
  ${EndIf}
  StrCpy $DpiPct $0
FunctionEnd

Function EnsureAssets
  ${If} $assetsExtracted == 1
    Return
  ${EndIf}
  InitPluginsDir
  StrCpy $assetsExtracted 1
  !insertmacro EMBED_ASSETS 100
  !insertmacro EMBED_ASSETS 125
  !insertmacro EMBED_ASSETS 150
  !insertmacro EMBED_ASSETS 175
  !insertmacro EMBED_ASSETS 200
  !insertmacro EMBED_ASSETS 225
  !insertmacro EMBED_ASSETS 250
  !insertmacro EMBED_ASSETS 275
  !insertmacro EMBED_ASSETS 300
FunctionEnd

!macro HideDlgItem id
  GetDlgItem $0 $HWNDPARENT ${id}
  ${If} $0 != 0
    ShowWindow $0 0
    System::Call 'user32::SetWindowPos(p $0, p 0, i -3000, i -3000, i 0, i 0, i 0x0015)'
  ${EndIf}
!macroend

Function StyleWindow
  ; 隐藏 NSIS 自带的后退/下一步/取消按钮
  !insertmacro HideDlgItem 1
  !insertmacro HideDlgItem 2
  !insertmacro HideDlgItem 3

  ; 隐藏经典 NSIS 界面残留的头部（白色横幅/图标/标题文字）与底部品牌区
  !insertmacro HideDlgItem 1028
  !insertmacro HideDlgItem 1034
  !insertmacro HideDlgItem 1035
  !insertmacro HideDlgItem 1036
  !insertmacro HideDlgItem 1037
  !insertmacro HideDlgItem 1038
  !insertmacro HideDlgItem 1039
  !insertmacro HideDlgItem 1045
  !insertmacro HideDlgItem 1256

  ; 窗口/页面背景设为纯白
  SetCtlColors $HWNDPARENT 0x000000 0xFFFFFF

  ; 无边框窗口（自定义最小化/关闭按钮），标题用于任务栏与 Alt+Tab
  System::Call 'user32::SetWindowTextW(p $HWNDPARENT, w "CookieTools 安装")'
  ; WS_POPUP | WS_VISIBLE | WS_CLIPCHILDREN
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i 0x92000000)'
  ; WS_EX_APPWINDOW | WS_EX_CONTROLPARENT
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i 0x00050000)'

  !insertmacro SPX $0 460
  !insertmacro SPX $1 520
  System::Call 'user32::GetSystemMetrics(i 0)i.r2'
  System::Call 'user32::GetSystemMetrics(i 1)i.r3'
  IntOp $4 $2 - $0
  IntOp $4 $4 / 2
  IntOp $5 $3 - $1
  IntOp $5 $5 / 2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i $4, i $5, i $0, i $1, i 0x0034)'

  ; Windows 11 圆角 + 窗口投影（低版本系统调用失败不影响）
  StrCpy $0 2
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i r0, i 4)'
  System::Call 'user32::GetClassLongW(p $HWNDPARENT, i -26)i.r0'
  IntOp $0 $0 | 0x00020000
  System::Call 'user32::SetClassLongW(p $HWNDPARENT, i -26, i $0)'
FunctionEnd

Function ChromeTimer
  ${NSD_KillTimer} ChromeTimer
  ${If} $pageDialog != 0
    System::Call 'user32::IsWindow(p $pageDialog)i.r0'
    ${If} $0 != 0
      Call StyleWindow
      SetCtlColors $pageDialog "" 0xFFFFFF
      Call ResizePageDialog
    ${EndIf}
  ${EndIf}
FunctionEnd

Function ResizePageDialog
  System::Call 'user32::GetClientRect(p $HWNDPARENT, @r1)'
  System::Call '*$1(i, i, i.r1, i.r2)'
  StrCpy $ClientW $1
  StrCpy $ClientH $2
  System::Call 'user32::SetWindowPos(p $pageDialog, p 0, i 0, i 0, i $ClientW, i $ClientH, i 0x0004)'
FunctionEnd

Function DragTimer
  ; 无边框窗口拖动：鼠标在顶部区域按下时跟随移动
  System::Call 'user32::GetAsyncKeyState(i 1)i.r0'
  IntOp $1 $0 & 0x8000
  ${If} $1 == 0
    StrCpy $dragActive 0
    Return
  ${EndIf}

  System::Call '*(i,i)p.r2'
  System::Call 'user32::GetCursorPos(p $2)'
  System::Call '*$2(i.r3,i.r4)'
  System::Free $2

  ${If} $dragActive == 1
    IntOp $5 $3 - $dragOffX
    IntOp $6 $4 - $dragOffY
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i $5, i $6, i 0, i 0, i 0x0005)'
    Return
  ${EndIf}

  System::Call '*(i,i,i,i)p.r2'
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, p $2)'
  System::Call '*$2(i.r5,i.r6,i.r7,i.r8)'
  System::Free $2

  !insertmacro SPX $9 230
  IntOp $9 $6 + $9
  ${If} $4 < $6
    Return
  ${EndIf}
  ${If} $4 > $9
    Return
  ${EndIf}
  ${If} $3 < $5
    Return
  ${EndIf}
  ${If} $3 > $7
    Return
  ${EndIf}

  ; 排除右上角窗口控制按钮区域
  !insertmacro SPX $9 40
  IntOp $9 $6 + $9
  ${If} $4 <= $9
    !insertmacro SPX $9 80
    IntOp $9 $7 - $9
    ${If} $3 >= $9
      Return
    ${EndIf}
  ${EndIf}

  StrCpy $dragActive 1
  IntOp $dragOffX $3 - $5
  IntOp $dragOffY $4 - $6
FunctionEnd

!macro CreateCaptionButtons
  CreateFont $fontGlyph "Microsoft YaHei UI" "10" "400"
  !insertmacro SPX $0 28
  !insertmacro SPX $1 24
  !insertmacro SPX $4 10
  ; 关闭
  !insertmacro SPX $3 36
  IntOp $2 $ClientW - $3
  ${NSD_CreateLabel} $2 $4 $0 $1 "×"
  Pop $R9
  ${NSD_AddStyle} $R9 0x1
  SendMessage $R9 ${WM_SETFONT} $fontGlyph 1
  SetCtlColors $R9 0x444444 0xFFFFFF
  ${NSD_OnClick} $R9 OnCloseClick
  ; 最小化
  !insertmacro SPX $3 68
  IntOp $2 $ClientW - $3
  ${NSD_CreateLabel} $2 $4 $0 $1 "—"
  Pop $R9
  ${NSD_AddStyle} $R9 0x1
  SendMessage $R9 ${WM_SETFONT} $fontGlyph 1
  SetCtlColors $R9 0x444444 0xFFFFFF
  ${NSD_OnClick} $R9 OnMinClick
!macroend

Function OnMinClick
  Pop $0
  ShowWindow $HWNDPARENT 6
FunctionEnd

Function OnCloseClick
  Pop $0
  Quit
FunctionEnd

; ============ 欢迎/安装页 ============

Function WelcomeCreate
  ${If} $autoInstall == 1
    Abort
  ${EndIf}

  Call EnsureAssets
  Call StyleWindow

  nsDialogs::Create 1018
  Pop $pageDialog
  ${If} $pageDialog == error
    Abort
  ${EndIf}
  Call ResizePageDialog
  SetCtlColors $pageDialog "" 0xFFFFFF

  CreateFont $fontUI "Microsoft YaHei UI" "9" "400"
  CreateFont $fontUIBold "Microsoft YaHei UI" "9" "700"
  CreateFont $fontLink "Microsoft YaHei UI" "10" "400"

  ; 品牌区：图标 + 产品名（版本号在运行时叠加）
  !insertmacro SPX $0 440
  !insertmacro SPX $1 172
  IntOp $2 $ClientW - $0
  IntOp $2 $2 / 2
  !insertmacro SPX $3 56
  StrCpy $brandX $2
  StrCpy $brandY $3
  ${NSD_CreateBitmap} $2 $3 $0 $1 ""
  Pop $hBrand
  ${NSD_SetBitmap} $hBrand "$PLUGINSDIR\brand-$DpiPct.bmp" $R9
  !insertmacro CreateVersionBadge

  ; 立即安装按钮
  !insertmacro SPX $0 320
  !insertmacro SPX $1 50
  IntOp $2 $ClientW - $0
  IntOp $2 $2 / 2
  !insertmacro SPX $3 278
  ${NSD_CreateBitmap} $2 $3 $0 $1 ""
  Pop $hInstallBtn
  ${NSD_SetBitmap} $hInstallBtn "$PLUGINSDIR\btn-$DpiPct.bmp" $R9
  ${NSD_OnClick} $hInstallBtn OnInstallClick

  ; 折叠区位置（以底部“自定义安装”为基准向上排布）
  !insertmacro SPX $9 22
  !insertmacro SPX $8 10
  !insertmacro SPX $7 12
  !insertmacro SPX $6 28
  !insertmacro SPX $5 24
  !insertmacro SPX $4 52

  IntOp $toggleY $ClientH - $4
  IntOp $checkY $toggleY - $7
  IntOp $checkY $checkY - $9
  IntOp $editY $checkY - $8
  IntOp $editY $editY - $6
  IntOp $labelY $editY - $5

  !insertmacro SPX $0 380
  IntOp $panelX $ClientW - $0
  IntOp $panelX $panelX / 2

  ; 折叠区：安装位置标题 + 更改
  !insertmacro SPX $0 200
  !insertmacro SPX $1 18
  ${NSD_CreateLabel} $panelX $labelY $0 $1 "安装位置"
  Pop $hDirLabel
  SendMessage $hDirLabel ${WM_SETFONT} $fontUI 1
  SetCtlColors $hDirLabel 0x80726B 0xFFFFFF
  ShowWindow $hDirLabel 0

  !insertmacro SPX $0 48
  !insertmacro SPX $1 18
  !insertmacro SPX $2 380
  IntOp $2 $panelX + $2
  !insertmacro SPX $3 48
  IntOp $2 $2 - $3
  ${NSD_CreateLabel} $2 $labelY $0 $1 "更改"
  Pop $hDirBrowse
  ${NSD_AddStyle} $hDirBrowse 0x2
  SendMessage $hDirBrowse ${WM_SETFONT} $fontUI 1
  SetCtlColors $hDirBrowse 0x514137 0xFFFFFF
  ${NSD_OnClick} $hDirBrowse OnBrowseClick
  ShowWindow $hDirBrowse 0

  ; 折叠区：安装路径输入框
  !insertmacro SPX $0 380
  !insertmacro SPX $1 28
  ${NSD_CreateText} $panelX $editY $0 $1 "$INSTDIR"
  Pop $hDirEdit
  SendMessage $hDirEdit ${WM_SETFONT} $fontUI 1
  ${NSD_OnChange} $hDirEdit OnDirChanged
  ShowWindow $hDirEdit 0

  ; 折叠区：为所有用户安装
  !insertmacro SPX $0 380
  !insertmacro SPX $1 22
  ${NSD_CreateCheckbox} $panelX $checkY $0 $1 "为所有用户安装（需要管理员权限）"
  Pop $hAllUsers
  SendMessage $hAllUsers ${WM_SETFONT} $fontUI 1
  SetCtlColors $hAllUsers 0x1F2328 0xFFFFFF
  ShowWindow $hAllUsers 0

  ; 自定义安装切换
  !insertmacro SPX $0 240
  !insertmacro SPX $1 28
  IntOp $2 $ClientW - $0
  IntOp $2 $2 / 2
  ${NSD_CreateLabel} $2 $toggleY $0 $1 "自定义安装  ∨"
  Pop $hToggle
  ${NSD_AddStyle} $hToggle 0x1
  SendMessage $hToggle ${WM_SETFONT} $fontLink 1
  SetCtlColors $hToggle 0x333333 0xFFFFFF
  ${NSD_OnClick} $hToggle OnToggleCustom

  !insertmacro CreateCaptionButtons

  SendMessage $pageDialog ${WM_SETFOCUS} $HWNDPARENT 0
  ${NSD_CreateTimer} ChromeTimer 80
  ${NSD_CreateTimer} DragTimer 30
  nsDialogs::Show
FunctionEnd

Function OnToggleCustom
  Pop $0
  ${If} $customShown == 1
    StrCpy $customShown 0
    ShowWindow $hDirLabel 0
    ShowWindow $hDirEdit 0
    ShowWindow $hDirBrowse 0
    ShowWindow $hAllUsers 0
    SendMessage $hToggle ${WM_SETTEXT} 0 "STR:自定义安装  ∨"
  ${Else}
    StrCpy $customShown 1
    ShowWindow $hDirLabel 5
    ShowWindow $hDirEdit 5
    ShowWindow $hDirBrowse 5
    ShowWindow $hAllUsers 5
    SendMessage $hDirEdit ${EM_SETSEL} 0 0
    SendMessage $hToggle ${WM_SETTEXT} 0 "STR:收起安装选项  ∧"
  ${EndIf}
FunctionEnd

Function OnDirChanged
  Pop $0
  StrCpy $dirCustomized 1
FunctionEnd

Function OnBrowseClick
  Pop $0
  ${NSD_GetText} $hDirEdit $R0
  ${If} $R0 == ""
    StrCpy $R0 $INSTDIR
  ${EndIf}
  nsDialogs::SelectFolderDialog "选择安装位置" "$R0"
  Pop $R1
  ${If} $R1 != "error"
  ${AndIf} $R1 != ""
    ${NSD_SetText} $hDirEdit "$R1"
    StrCpy $dirCustomized 1
  ${EndIf}
FunctionEnd

Function OnInstallClick
  Pop $0

  ; 读取用户修改的安装目录
  ${NSD_GetText} $hDirEdit $R0
  ${If} $R0 != ""
    StrCpy $INSTDIR $R0
  ${EndIf}

  ${NSD_GetState} $hAllUsers $R1
  ${If} $R1 == ${BST_CHECKED}
    ${If} ${UAC_IsAdmin}
      StrCpy $R2 $INSTDIR
      !insertmacro setInstallModePerAllUsers
      ${If} $dirCustomized == 1
        StrCpy $INSTDIR $R2
      ${EndIf}
    ${Else}
      ${If} $dirCustomized == 1
        ClearErrors
        Delete "$TEMP\cookietools-install-dir.txt"
        FileOpen $9 "$TEMP\cookietools-install-dir.txt" w
        ${If} $9 != -1
          FileWriteUTF16LE $9 "$INSTDIR"
          FileClose $9
        ${EndIf}
      ${Else}
        Delete "$TEMP\cookietools-install-dir.txt"
      ${EndIf}
      ShowWindow $HWNDPARENT 0
      !insertmacro UAC_RunElevated
      ${If} $0 == 0
        ${If} $1 == 1
          ; 外层实例：提权后的内层实例会接管安装
          Quit
        ${EndIf}
      ${EndIf}
      ${If} $0 == 1223
        ; 用户取消 UAC
      ${ElseIf} $0 == 1062
        MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "登录服务未运行，无法提权，已取消安装。"
      ${ElseIf} $0 != 0
        MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "无法提权，错误码：$0"
      ${ElseIf} $1 == 3
        MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "请使用管理员账户登录后再试。"
      ${ElseIf} $2 == 0x666666
        MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "提权后的进程没有管理员权限，已取消安装。"
      ${EndIf}
      ShowWindow $HWNDPARENT 5
      BringToFront
      Return
    ${EndIf}
  ${EndIf}

  StrCpy $installReady 1
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $HWNDPARENT ${WM_COMMAND} 1 $0
FunctionEnd

Function WelcomeLeave
  ${If} $installReady != 1
    Abort
  ${EndIf}
FunctionEnd

; ============ 安装进度页 ============

Function InstPre
FunctionEnd

Function InstShow
  Call StyleWindow
  CreateFont $fontUI "Microsoft YaHei UI" "9" "400"

  System::Call 'user32::GetClientRect(p $HWNDPARENT, @r1)'
  System::Call '*$1(i, i, i.r1, i.r2)'
  StrCpy $ClientW $1
  StrCpy $ClientH $2

  FindWindow $R0 "#32770" "" $HWNDPARENT
  ${If} $R0 == 0
    Return
  ${EndIf}
  System::Call 'user32::SetWindowPos(p $R0, p 0, i 0, i 0, i $ClientW, i $ClientH, i 0x0004)'
  SetCtlColors $R0 "" 0xFFFFFF

  ; 进度条 (1004) 与状态文字 (1006)
  GetDlgItem $R1 $R0 1004
  GetDlgItem $R2 $R0 1006
  GetDlgItem $R3 $R0 1016
  GetDlgItem $R4 $R0 1027

  ${If} $R3 != 0
    ShowWindow $R3 0
  ${EndIf}
  ${If} $R4 != 0
    ShowWindow $R4 0
  ${EndIf}

  !insertmacro SPX $0 320
  !insertmacro SPX $1 10
  IntOp $2 $ClientW - $0
  IntOp $2 $2 / 2
  !insertmacro SPX $3 244
  ${If} $R1 != 0
    System::Call 'user32::SetWindowPos(p $R1, p 0, i $2, i $3, i $0, i $1, i 0x0014)'
    System::Call 'uxtheme::SetWindowTheme(p $R1, w "", w "")'
    System::Call 'user32::GetWindowLongW(p $R1, i -16)i.r0'
    IntOp $0 $0 | 0x1 ; PBS_SMOOTH
    System::Call 'user32::SetWindowLongW(p $R1, i -16, i $0)'
    SendMessage $R1 ${PBM_SETBARCOLOR} 0 0x00100E0D
    SendMessage $R1 ${PBM_SETBKCOLOR} 0 0x00F5F3F2
  ${EndIf}

  ${If} $R2 != 0
    !insertmacro SPX $0 320
    !insertmacro SPX $1 24
    IntOp $2 $ClientW - $0
    IntOp $2 $2 / 2
    !insertmacro SPX $3 268
    System::Call 'user32::SetWindowPos(p $R2, p 0, i $2, i $3, i $0, i $1, i 0x0014)'
    System::Call 'user32::GetWindowLongW(p $R2, i -16)i.r0'
    IntOp $0 $0 & 0xFFFFFFE0
    IntOp $0 $0 | 0x1 ; SS_CENTER
    System::Call 'user32::SetWindowLongW(p $R2, i -16, i $0)'
    SetCtlColors $R2 0x333333 0xFFFFFF
    SendMessage $R2 ${WM_SETFONT} $fontUI 1
    SendMessage $R2 ${WM_SETTEXT} 0 "STR:正在安装 CookieTools，请稍候…"
  ${EndIf}
FunctionEnd

Function InstLeave
FunctionEnd

; ============ 完成页 ============

Function FinishCreate
  Call EnsureAssets
  Call StyleWindow

  nsDialogs::Create 1018
  Pop $pageDialog
  ${If} $pageDialog == error
    Abort
  ${EndIf}
  Call ResizePageDialog
  SetCtlColors $pageDialog "" 0xFFFFFF

  CreateFont $fontUI "Microsoft YaHei UI" "9" "400"
  CreateFont $fontUIBold "Microsoft YaHei UI" "10" "700"
  CreateFont $fontLink "Microsoft YaHei UI" "9" "400"

  !insertmacro SPX $0 440
  !insertmacro SPX $1 172
  IntOp $2 $ClientW - $0
  IntOp $2 $2 / 2
  !insertmacro SPX $3 56
  StrCpy $brandX $2
  StrCpy $brandY $3
  ${NSD_CreateBitmap} $2 $3 $0 $1 ""
  Pop $hFinishBrand
  ${NSD_SetBitmap} $hFinishBrand "$PLUGINSDIR\brand-$DpiPct.bmp" $R9
  !insertmacro CreateVersionBadge

  !insertmacro SPX $0 440
  !insertmacro SPX $1 24
  IntOp $2 $ClientW - $0
  IntOp $2 $2 / 2
  !insertmacro SPX $3 262
  ${NSD_CreateLabel} $2 $3 $0 $1 "安装完成，感谢使用 CookieTools"
  Pop $R0
  ${NSD_AddStyle} $R0 0x1
  SendMessage $R0 ${WM_SETFONT} $fontUIBold 1
  SetCtlColors $R0 0x373737 0xFFFFFF

  !insertmacro SPX $0 320
  !insertmacro SPX $1 50
  IntOp $2 $ClientW - $0
  IntOp $2 $2 / 2
  !insertmacro SPX $3 308
  ${NSD_CreateBitmap} $2 $3 $0 $1 ""
  Pop $hFinishBtn
  ${NSD_SetBitmap} $hFinishBtn "$PLUGINSDIR\btn-finish-$DpiPct.bmp" $R9
  ${NSD_OnClick} $hFinishBtn OnFinishLaunch

  !insertmacro SPX $0 220
  !insertmacro SPX $1 22
  IntOp $2 $ClientW - $0
  IntOp $2 $2 / 2
  !insertmacro SPX $3 384
  ${NSD_CreateLabel} $2 $3 $0 $1 "完成，关闭安装程序"
  Pop $hFinishClose
  ${NSD_AddStyle} $hFinishClose 0x1
  SendMessage $hFinishClose ${WM_SETFONT} $fontLink 1
  SetCtlColors $hFinishClose 0x80726B 0xFFFFFF
  ${NSD_OnClick} $hFinishClose OnFinishClose

  !insertmacro CreateCaptionButtons

  SendMessage $pageDialog ${WM_SETFOCUS} $HWNDPARENT 0
  ${NSD_CreateTimer} ChromeTimer 80
  ${NSD_CreateTimer} DragTimer 30
  nsDialogs::Show
FunctionEnd

Function OnFinishLaunch
  Pop $0
  HideWindow
  Call StartApp
  Quit
FunctionEnd

Function OnFinishClose
  Pop $0
  Quit
FunctionEnd

Function FinishLeave
FunctionEnd

Function StartApp
  ${if} ${isUpdated}
    StrCpy $1 "--updated"
  ${else}
    StrCpy $1 ""
  ${endif}
  ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
FunctionEnd

; ============ 安装主体 ============

Function .onInit
  SetOutPath $INSTDIR

  !insertmacro check64BitAndSetRegView

  ${IfNot} ${UAC_IsInnerInstance}
    !insertmacro ALLOW_ONLY_ONE_INSTALLER_INSTANCE
  ${EndIf}

  Call ComputeDpi
  !insertmacro initMultiUser

  StrCpy $installReady 0
  StrCpy $dirCustomized 0
  StrCpy $customShown 0
  StrCpy $autoInstall 0

  ${If} ${UAC_IsInnerInstance}
    !insertmacro setInstallModePerAllUsers
    StrCpy $autoInstall 1
    ${If} ${FileExists} "$TEMP\cookietools-install-dir.txt"
      FileOpen $9 "$TEMP\cookietools-install-dir.txt" r
      ${If} $9 != -1
        FileReadUTF16LE $9 $0
        FileClose $9
        ${If} $0 != ""
          StrCpy $INSTDIR $0
        ${EndIf}
      ${EndIf}
      Delete "$TEMP\cookietools-install-dir.txt"
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "install" INSTALL_SECTION_ID
  InitPluginsDir

  ${IfNot} ${Silent}
    SetDetailsPrint none
  ${EndIf}

  StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  !insertmacro setLinkVars

  ${ifNot} ${UAC_IsInnerInstance}
    Call CheckRunningApp
  ${endif}

  StrCpy $keepShortcuts "false"
  !insertmacro setIsTryToKeepShortcuts
  ${if} $isTryToKeepShortcuts == "true"
    ReadRegStr $R1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KeepShortcuts
    ${if} $R1 == "true"
    ${andIf} ${FileExists} "$appExe"
      StrCpy $keepShortcuts "true"
    ${endIf}
  ${endif}

  !insertmacro uninstallOldVersion SHELL_CONTEXT
  !insertmacro handleUninstallResult SHELL_CONTEXT

  ${if} $installMode == "all"
    !insertmacro uninstallOldVersion HKEY_CURRENT_USER
    !insertmacro handleUninstallResult HKEY_CURRENT_USER
  ${endIf}

  SetOutPath $INSTDIR

  !ifdef UNINSTALLER_ICON
    File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
  !endif

  !insertmacro extractEmbeddedAppPackage

  ; electron always uses per user app data
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}
  !insertmacro copyFile "$EXEPATH" "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}

  ; 自定义脚本不走 electron-builder 的预编译卸载器，改为安装时直接写出卸载程序
  WriteUninstaller "$INSTDIR\${UNINSTALL_FILENAME}"

  !insertmacro registryAddInstallInfo
  !insertmacro addStartMenuLink $keepShortcuts
  !insertmacro addDesktopLink $keepShortcuts

  ${if} ${FileExists} "$newStartMenuLink"
    StrCpy $launchLink "$newStartMenuLink"
  ${else}
    StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${endif}

  !ifmacrodef registerFileAssociations
    !insertmacro registerFileAssociations
  !endif

  !ifmacrodef customInstall
    !insertmacro customInstall
  !endif

  SetAutoClose true
  ${if} ${isForceRun}
  ${andIf} ${Silent}
    HideWindow
    Call StartApp
  ${endIf}
SectionEnd

!include "uninstaller.nsh"
