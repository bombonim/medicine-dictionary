# AS 수리내역 서버 (Supabase · 서울)

- 프로젝트: `as-repair` (ref `llwcprfwyrtftwgrvsaa`, ap-northeast-2)
- `schema.sql`: 표 · 권한(RLS) · 저장 함수 · 사진 저장소. 여러 번 실행해도 되게 작성됨 (SQL Editor에 붙여 넣고 실행)
- `functions/staff/index.ts`: 로그인 · 직원 관리 서버 함수 (verify_jwt 끔, 함수 안에서 직접 확인)
  - 비밀값 `PIN_PEPPER`가 Edge Function Secrets에 있어야 함. **바꾸면 모든 직원 비밀번호가 무효**가 되니 바꾸지 말 것
- 앱은 `as-repair/cloud.js`의 주소와 공개용(publishable) 키로 접속함. service_role / secret 키는 앱에 넣지 않음

로그인: 이니셜 + PIN 4자리. 5번 틀리면 15분 잠김. 관리자가 직원 추가 · 비밀번호 재설정 · 막기.
직원이 한 명도 없으면 앱이 "첫 관리자 만들기" 화면을 보여 줌.
