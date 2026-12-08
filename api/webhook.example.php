<?php
// 개선 요청 자동 처리(Mac) 웹훅 설정 샘플.
// 이 파일을 같은 폴더의 webhook.php 로 복사해 NAS에만 둔다. webhook.php 는 저장소에 커밋 금지.
// url 은 /trigger 까지 포함한 전체 주소(예: http://192.168.0.100:8789/trigger), token 은 Mac 쪽 AUTO_IMPROVE_WEBHOOK_TOKEN 과 같은 값.
// url·token 이 비어 있으면 환경 변수 AUTO_IMPROVE_WEBHOOK_URL / AUTO_IMPROVE_WEBHOOK_TOKEN 을 사용하고, 둘 중 하나라도 없으면 발신하지 않는다.
return array('url' => '', 'token' => '');
