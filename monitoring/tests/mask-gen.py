import json,datetime
base=datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(minutes=2)
def ts(i): return (base+datetime.timedelta(seconds=i)).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3]+'Z'
msgs=[
 ('server','orders/create','failed login password=hunter2secret for user'),
 ('server','auth','header Authorization: Bearer abc123def456ghi789 rejected'),
 ('client','/','GET /api/x?token=SUPERSECRETTOKEN&page=2 failed'),
 ('server','auth','jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c leaked'),
 ('server','register','national id 29901011234567 invalid'),
 ('server','api','body {"api_key":"AKIA_SECRET_VALUE_1","note":"ok"} bad'),
 ('server','api','Set-Cookie: session=cookie_secret_abc; HttpOnly'),
 ('server','boot','key -----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY----- present'),
 ('server','ok','plain error: Firestore timeout after 5000ms on orders/list'),
 ('client','/','client_secret: s3cr3tvalue123 posted'),
]
with open('' + __import__('os').environ.get('LOGDIR','/tmp/e2e/logs') + '/app-errors.jsonl','w',encoding='utf-8') as f:
    for i,(src,route,m) in enumerate(msgs):
        f.write(json.dumps({"ts":ts(i),"level":"error","source":src,"route":route,"status":500,"message":m,"stack":"at fn (file.js:1:1)","url":"/api/"+route,"uid":"u1"},ensure_ascii=False)+'\n')
print(len(msgs),'lines')
