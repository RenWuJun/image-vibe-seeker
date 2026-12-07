!ifndef BUILD_UNINSTALLER
  ; The finish page owns shortcut creation. Keep the builder's normal uninstall cleanup.
  !define DO_NOT_CREATE_DESKTOP_SHORTCUT
  ; Advance from file extraction to the completion page without an extra click.
  AutoCloseWindow true
  Var desktopCheckbox
  Var openAfterInstall

  !macro finishStrings language installed shortcut open exit
    LangString ivsInstalled ${language} "${installed}"
    LangString ivsShortcut ${language} "${shortcut}"
    LangString ivsOpen ${language} "${open}"
    LangString ivsExit ${language} "${exit}"
  !macroend

  !macro customHeader
    !insertmacro finishStrings ${LANG_ENGLISH} "Installation complete" "Create a desktop shortcut" "Open Image Vibe Seeker" "Exit"
    !insertmacro finishStrings ${LANG_SIMPCHINESE} "安装完成" "创建桌面快捷方式" "打开 Image Vibe Seeker" "退出"
    !insertmacro finishStrings ${LANG_SPANISHINTERNATIONAL} "Instalación completada" "Crear un acceso directo en el escritorio" "Abrir Image Vibe Seeker" "Salir"
    !insertmacro finishStrings ${LANG_JAPANESE} "インストールが完了しました" "デスクトップにショートカットを作成する" "Image Vibe Seeker を開く" "終了"
    !insertmacro finishStrings ${LANG_FRENCH} "Installation terminée" "Créer un raccourci sur le bureau" "Ouvrir Image Vibe Seeker" "Quitter"
    !insertmacro finishStrings ${LANG_GERMAN} "Installation abgeschlossen" "Desktopverknüpfung erstellen" "Image Vibe Seeker öffnen" "Beenden"
    !insertmacro finishStrings ${LANG_RUSSIAN} "Установка завершена" "Создать ярлык на рабочем столе" "Открыть Image Vibe Seeker" "Выход"
    !insertmacro finishStrings ${LANG_KOREAN} "설치 완료" "바탕 화면에 바로 가기 만들기" "Image Vibe Seeker 열기" "종료"
  !macroend

  !macro customFinishPage
    Page custom ShowInstallComplete LeaveInstallComplete

    Function ShowInstallComplete
      !insertmacro MUI_HEADER_TEXT "$(ivsInstalled)" "${PRODUCT_NAME}"
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}
      ${NSD_CreateCheckbox} 0 8u 100% 16u "$(ivsShortcut)"
      Pop $desktopCheckbox
      ${If} ${FileExists} "$newDesktopLink"
        ${NSD_Check} $desktopCheckbox
      ${EndIf}
      ${NSD_CreateButton} 0 34u 150u 20u "$(ivsOpen)"
      Pop $0
      ${NSD_OnClick} $0 OpenInstalledApp
      SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:$(ivsExit)"
      nsDialogs::Show
    FunctionEnd

    Function OpenInstalledApp
      Pop $0
      StrCpy $openAfterInstall 1
      System::Call 'user32::PostMessageW(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
    FunctionEnd

    Function LeaveInstallComplete
      ${NSD_GetState} $desktopCheckbox $0
      ${If} $0 == ${BST_CHECKED}
        CreateShortcut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${PRODUCT_NAME}"
        WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
      ${ElseIf} ${FileExists} "$newDesktopLink"
        WinShell::UninstShortcut "$newDesktopLink"
        Delete "$newDesktopLink"
      ${EndIf}
      ${If} $openAfterInstall == 1
        ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
      ${EndIf}
    FunctionEnd
  !macroend
!endif
