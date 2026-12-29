# Grok Build 사용량 시계

Windows PC에 로그인된 Grok Build 사용량을 SmallTV 240×240 화면에 그립니다.

화면에는 CURSOR, OTHER 사용률과 다음 리셋까지 남은 기간이 나옵니다.

![예시 화면](docs/preview.png)

## 준비

- Windows
- [Cursor](https://cursor.com) (Grok Build 로그인 상태)
- 같은 Wi-Fi에 있는 SmallTV

사용량은 이 PC의 Cursor 로그인 정보를 읽어 `cursor.com`에 조회합니다. 로그인 토큰은 저장소에 포함되지 않고, 시계에도 올라가지 않습니다.

## 실행

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1 --once --ip 172.20.1.50
powershell -ExecutionPolicy Bypass -File .\start.ps1 --ip 172.20.1.50
```

`--ip`를 생략하면 같은 네트워크에서 시계를 찾습니다. Cursor 설치 위치가 다르면 `CURSOR_EXE`에 `Cursor.exe` 경로를 넣습니다.

미리보기만 만들려면 `--sample --once`를 붙입니다. 이 경우 시계에는 쓰지 않습니다.

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1 --sample --once
```

사용량은 기본 10분마다 확인합니다. `--interval`(초)로 바꿀 수 있고 최소 60초입니다. 화면에 나오는 퍼센트나 리셋 기간이 그대로면 시계에 다시 쓰지 않습니다. 마지막으로 올린 내용은 `out\clock-state.json`에 남습니다.

시계 화면이 다른 테마로 바뀌어 있으면 `--resend`(초, 기본 3600) 간격으로만 되돌립니다. 같은 파일이 이미 있으면 업로드하지 않고 표시만 바꿉니다.

미리보기는 `out\preview.png`에 저장됩니다.

## 시계

- 순정 SmallTV-Ultra: 사진 앨범에 GIF를 올리고 그 화면을 고정합니다.
- `smalltv-ultra-korean-custom-firmware`: GIF 업로드 후 재생합니다. 이 펌웨어의 GIF 기능은 아직 개발 중으로 표시되어 있습니다.

펌웨어는 이 프로그램이 바꾸지 않습니다.

## 날씨 시계 캐릭터

별도 SmallTV-Ultra의 날씨 화면 오른쪽 아래 80×80 GIF만 바꿉니다.

```powershell
$env:ELECTRON_RUN_AS_NODE = "1"
& $env:CURSOR_EXE .\apply-user-gif.js --src .\assets\weather-src.gif --ip 172.20.1.50
& $env:CURSOR_EXE .\keep-weather-gif.js --ip 172.20.1.50
```

`keep-weather-gif.js`는 기본 10분마다 확인합니다. 시계에 같은 파일이 있고 그 GIF가 선택되어 있으면 다시 쓰지 않습니다. `--interval`은 최소 60초입니다.
