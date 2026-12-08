# Gorn Embedded System · Jonggorn Bin

Jonggorn Bin เป็นต้นแบบรถถังขยะล้อ Mecanum ที่ใช้ ESP32 ควบคุมมอเตอร์และอ่านเซ็นเซอร์ ผู้ใช้ขับรถจากหน้าเว็บของ ESP32 หรือ Dashboard บนคอมพิวเตอร์ ส่วนกล้อง USB ช่วยจัดถังให้ตรงกับตำแหน่งปล่อยของจากมือ

[คู่มือ Dashboard และการติดตั้ง](JonggornDashboard/README.md) · [เฟิร์มแวร์รถ ESP32](ESP32_CAR.ino) · [คู่มือ hand-tracker](hand-tracker/README.md) · [Firebase](config/firebase/README.md) · [Discord](config/discord/README.md)

## Firebase SDK

Dashboard ใช้ Firebase JavaScript SDK จาก Firebase CDN เพื่อเชื่อมต่อกับ Realtime Database โดยเลือกแหล่งข้อมูล **Firebase Cloud** ที่หน้า Overview ส่วน Gateway ใช้ Firebase Admin SDK ฝั่ง Node.js เขียนข้อมูลขึ้น Cloud

ติดตั้ง dependencies จากโฟลเดอร์โปรเจกต์ที่มี `package.json` ด้วย Node.js 24.12 ขึ้นไปตามข้อกำหนดของ dependencies ใน lockfile

```bash
npm install
```

### Gateway ส่งข้อมูลเข้า Firebase

`JonggornDashboard/server.mjs` ดึงข้อมูลจาก ESP32 ทุก 2 วินาทีและเก็บลงคิวบนดิสก์ก่อนส่งเข้า Realtime Database เหตุการณ์ล่าสุดอยู่ที่ `telemetry/latest` และประวัติเหตุการณ์อยู่ที่ `telemetry/history` สูงสุด 1,000 รายการ

Gateway ใช้ Firebase Admin SDK ผ่าน HTTPS และ Service Account credential สร้าง key จาก **Firebase Console → Project settings → Service accounts → Generate new private key** แล้ววางไว้ที่ `config/firebase/serviceAccountKey.json` เพื่อให้ Gateway โหลดให้อัตโนมัติ หากเก็บ key ไว้ที่อื่น ให้ตั้ง `GOOGLE_APPLICATION_CREDENTIALS` เป็นพาธไฟล์ JSON ก่อนเปิด Gateway ไฟล์ key ใช้สิทธิ์ระดับเซิร์ฟเวอร์และต้องเก็บนอก Git [วิธีตั้งค่า Firebase](config/firebase/README.md)

เปิดการแจ้งเตือน Discord ด้วยไฟล์ `config/discord/webhook-url.txt` หรือ environment variable `DISCORD_WEBHOOK_URL` Gateway ส่งแจ้งเตือนหลัง Firebase ยืนยันการบันทึกเหตุการณ์ เช่น ถังเต็ม เซ็นเซอร์ผิดเกณฑ์ หรือการเชื่อมต่อรถขาดและกลับมา [วิธีตั้งค่า Discord](config/discord/README.md)

Gateway ใช้เกณฑ์น้ำ 0–50 ADC, ความชื้น 40–60%, อุณหภูมิ 20–35 °C และถือว่าระยะอัลตราโซนิกไม่เกิน 3 ซม. เป็น `bin_full` เมื่อค่าน้ำ ความชื้น หรืออุณหภูมิอยู่นอกเกณฑ์จะบันทึก `sensor_abnormal` และบันทึก `sensor_normal` เมื่อกลับมาปกติ Gateway บันทึก `connection_lost` หลังอ่าน ESP32 ล้มเหลว 3 ครั้งติดต่อกัน และบันทึก `connection_restored` เมื่ออ่านข้อมูลครบได้อีกครั้ง ส่วน `normal_snapshot` บันทึกทุก 15 วินาทีในสถานะ `ready`

หน้า Overview แบบสดอ่าน `GET /sensors` ส่วนการบันทึกแบบมี ACK ใช้เส้นทางด้านล่าง Gateway ประเมินสถานะและเขียนเหตุการณ์เมื่อมีค่าตัวเลขครบทั้ง `water_raw`, `temperature_c`, `humidity_percent` และ `distance_cm`

### โครงสร้างข้อมูลที่ Dashboard อ่าน

- `telemetry/latest` สำหรับสถานะและเหตุการณ์ล่าสุด
- `telemetry/history` สำหรับประวัติ โดยอ่านได้สูงสุด 1,000 รายการล่าสุด
- `telemetry/samples` สำหรับข้อมูลแต่ละชุดที่รับจาก ESP32 พร้อม `sample_id` เก็บล่าสุดได้ 2,048 ชุด Dashboard ใช้ sample ล่าสุดจาก path นี้แสดงค่าตัวเลขใน Stat box

รายการเหตุการณ์มี `timestamp`, `event`, `status`, `distance_cm`, `water_adc`, `humidity_percent`, `temperature_c` และ `abnormal_sensors` ส่วนข้อมูลใน `telemetry/samples` ใช้ชื่อฟิลด์จาก ESP32 และเพิ่ม `sample_id` กับ `timestamp` โหมด Firebase Cloud ของ Dashboard อ่านตัวเลขใน Stat box จาก sample ล่าสุด อ่านสถานะจาก `telemetry/latest` และอ่านประวัติจาก `telemetry/history` กำหนด Firebase Realtime Database Security Rules ให้อ่าน `telemetry` ได้ตามต้องการ โดยไม่เปิด public write

### เดโม E4 การส่งซ้ำและเก็บข้อมูลรอส่ง

1. ต่อคอมให้เข้าถึง IP ของรถ ก่อนเปิด Gateway ให้เรียก `GET /telemetry/pending` ที่ IP นั้นสองครั้ง จะเห็น `sample_id` และค่าชุดเดิม จากนั้นเปิด Gateway เมื่อเก็บข้อมูลลงดิสก์แล้วจะส่ง `POST /telemetry/ack?id=<sample_id>` ให้ ESP32 ส่งชุดถัดไป
2. ตัดเฉพาะอินเทอร์เน็ตของ Gateway โดยให้ Gateway ยังติดต่อ ESP32 ได้ ถ้าใช้ฮอตสปอตมือถือ ให้ปิดข้อมูลมือถือโดยคงฮอตสปอตไว้หากโทรศัพท์รองรับ ดู `JonggornDashboard/telemetry-queue.jsonl` เพื่อยืนยันว่ามีข้อมูลสะสมและ Gateway ยังตอบ ACK ได้
3. ต่ออินเทอร์เน็ตกลับ ดูข้อมูลใน `telemetry/samples` และตรวจว่าคิวลดลงหลัง Firebase ยืนยัน ID เดิมจะเขียนทับที่เดิมถ้าต้องส่งซ้ำ

ESP32 เก็บข้อมูลที่รอ ACK หนึ่งชุดใน RAM คิวของ Gateway ใช้ต่อได้หลังปิดเปิดโปรแกรม เก็บได้สูงสุด 2,048 รายการ เมื่อเต็ม Gateway จะรอจนมีพื้นที่ก่อนตอบ ACK ใช้ Gateway หนึ่งโปรเซสต่อคิว หรือกำหนดไฟล์แยกผ่าน `ESP32_TELEMETRY_QUEUE`

## Project overview

ระบบแบ่งเป็นสามส่วน คอมพิวเตอร์รัน **Jonggorn Bin Dashboard** บน Node.js และเป็นจุดเชื่อมกับอุปกรณ์ รถใช้ **ESP32** รับคำสั่งมอเตอร์ผ่าน Wi-Fi ส่วน **hand-tracker** รันบนคอมพิวเตอร์เพื่อวิเคราะห์ภาพจากกล้อง USB ด้วย MediaPipe, OpenCV และ ONNX Runtime

| ส่วนของโครงการ | การทำงาน |
| --- | --- |
| **Overview** | แสดงระยะ ระดับน้ำดิบ อุณหภูมิ ความชื้น และสถานะเชื่อมต่อ ESP32 มีโหมดข้อมูลตัวอย่างสำหรับเปิดดูหน้าเว็บเมื่อยังไม่มีอุปกรณ์ |
| **History** | บันทึกค่าจริงและเหตุการณ์เชื่อมต่อในเบราว์เซอร์ ค้นหาหรือกรองตามวันที่และประเภทได้ |
| **Camera** | เปิดภาพ JPEG/MJPEG จากกล้องเครือข่าย หรือใช้กล้อง USB ประมวลผลมือ การกำมือ และกรอบถัง รวมถึงกล่องกระดาษที่ใช้เป็นถังต้นแบบ |
| **Motor Control** | ขับเดินหน้า ถอยหลัง เลี้ยวซ้ายและขวาด้วยเมาส์ สัมผัส หรือคีย์บอร์ด เลือกความเร็วเป็นเปอร์เซ็นต์และกดค้างเพื่อขับ |
| **จัดรถให้ตรงจุดปล่อยมือ** | ให้ผู้ใช้บันทึกตำแหน่งอ้างอิงก่อน แล้วกดค้างเพื่อให้ระบบเลือกเดินหน้าหรือถอยหลังจากภาพสด |

## จากภาพกล้องไปถึงการจัดตำแหน่งรถ

1. กล้อง USB ส่งภาพให้โปรแกรมตรวจจับมือและวัตถุ โปรแกรมหาจุด Grip จากปลายนิ้วโป้ง นิ้วชี้ และนิ้วกลาง แล้วใช้กึ่งกลางกรอบถังเป็นจุดอ้างอิงของรถ
2. ผู้ใช้จัดถังให้อยู่ใต้มือในตำแหน่งที่จะปล่อยจริง แล้วกดบันทึกเพื่อกำหนดระยะอ้างอิงของสองจุดบนภาพ
3. เมื่อกดค้างให้จัดรถ ระบบตรวจช่วงคลาดเคลื่อนแนวตั้งก่อน หากถังอยู่ขวาของตำแหน่งเป้าหมายจะสั่งถอยหลัง หากอยู่ซ้ายจะสั่งเดินหน้า
4. รถจะหยุดเมื่อเข้าแนวหรือผู้ใช้ปล่อยปุ่ม ระบบพักส่งคำสั่งเมื่อข้อมูลตรวจจับขาดช่วงและหยุดเมื่อหลุดต่อเนื่อง ผู้ใช้จึงเป็นคนเริ่มและยุติการเคลื่อนที่ได้ระหว่างจัดตำแหน่ง

ความลึกในขั้นคาลิเบรตวัดจากพิกัดบนภาพ กล้องต้องคงมุมเดิมหลังบันทึก และผู้ใช้เป็นคนปล่อยของเอง ระยะที่แสดงบนหน้า Overview มาจากเซ็นเซอร์และใช้แสดงสถานะแยกจากการจัดแนวด้วยกล้อง

## สถาปัตยกรรม

```mermaid
flowchart LR
    User[ผู้ใช้และเบราว์เซอร์] <-->|แดชบอร์ดบน localhost| Server[Node.js]
    Server <-->|เซ็นเซอร์ ACK และคำสั่งขับ| ESP[ESP32]
    Server --> Queue[คิว JSONL บนดิสก์]
    Queue -->|อัปโหลดเมื่อออนไลน์| Firebase[Firebase Realtime Database]
    ESP --> Wheels[รถล้อ Mecanum]
    Server <-->|ภาพที่วาดผลตรวจจับแล้ว| Detection[Python และ hand-tracker]
    USB[กล้อง USB] --> Detection
    Network[กล้องเครือข่าย] -->|ภาพ JPEG หรือ MJPEG| User
```

- Node.js ทำหน้าที่เป็นตัวกลาง หน้าเว็บเรียก API บนเครื่องเดียวกัน แล้วเซิร์ฟเวอร์ส่งต่อคำขอที่ต้องคุยกับ ESP32
- Python รันการตรวจจับบนเครื่องที่เสียบกล้อง USB และส่งภาพพร้อมพิกัดกลับให้เว็บ การใช้กล้องเครือข่ายใน Dashboard ใช้สำหรับดูภาพ
- โหมดข้อมูลสดเก็บประวัติใน `localStorage` ของเบราว์เซอร์ ส่วนโหมด Firebase Cloud อ่านประวัติจาก Realtime Database ตัว Dashboard เปิดที่ `127.0.0.1` โดยค่าเริ่มต้น

## เริ่มทดลอง

1. รัน `npm install` ที่ root จากนั้นเปิด [โฟลเดอร์ JonggornDashboard](JonggornDashboard/) แล้วดับเบิลคลิก `Start Dashboard.cmd` หรือรัน `node server.mjs` จากโฟลเดอร์นั้น
2. เปิด [Dashboard ที่พอร์ต 8765](http://127.0.0.1:8765/#overview) ซึ่ง Node ให้บริการทั้งหน้าเว็บและ API แล้วเลือก **ข้อมูลตัวอย่าง** ใน Overview เพื่อทดลองก่อนเชื่อมอุปกรณ์
3. ถ้าต้องการใช้การตรวจจับ ให้ติดตั้ง Python และโมเดลตาม [คู่มือ Dashboard](JonggornDashboard/README.md) แล้วเปิด **Camera → กล้อง USB พร้อมตรวจจับ**

### ก่อนเชื่อมต่อรถจริง

ใน Arduino IDE ให้ติดตั้ง ESP32 board package และ DHT sensor library แล้วเปิด `ESP32_CAR.ino` จากโฟลเดอร์ชื่อ `ESP32_CAR` วาง `secrets.h` ไว้ข้างสเก็ตช์ และใช้ [`secrets.example.h`](secrets.example.h) เป็นตัวอย่างในการตั้ง `CAR_SSID`, `CAR_PASSWORD` และ `OTA_PASSWORD` รหัส Wi-Fi ต้องยาว 8–63 อักขระ ให้ตั้งรหัส OTA แยกจากรหัส Wi-Fi โดย Git จะข้ามไฟล์ `secrets.h` โดยอัตโนมัติ

เลือกโหมด Wi‑Fi จาก `secrets.h`

- **ฮอตสปอตมือถือหรือเราเตอร์ (STA)** ตั้ง `SHARED_WIFI_SSID` และ `SHARED_WIFI_PASSWORD` ให้ตรงกับเครือข่าย 2.4 GHz ที่จะใช้ จากนั้นต่อคอมเข้าเครือข่ายเดียวกัน โหมดนี้ใช้ Wi‑Fi เส้นเดียวทั้งคุยกับรถและส่งข้อมูลเข้า Firebase หากเครือข่ายหลุด บอร์ดจะลองเชื่อมต่อใหม่
- **Wi‑Fi ของรถ (AP)** เว้น `SHARED_WIFI_SSID` ว่าง แล้วต่อคอมเข้า Wi‑Fi ตาม `CAR_SSID` รถอยู่ที่ `192.168.4.1`

หลังแฟลช เปิด Serial Monitor ที่ `115200` และดูบรรทัด `Car ready at http://...` เปิด URL นั้นเพื่อควบคุมรถโดยตรง หรือใช้ตั้งค่า `ESP32_URL` ให้ Dashboard ทั้งสองทางใช้ `POST /stop` และ `POST /drive?direction=...&s=...` และอ่านเซ็นเซอร์จาก `GET /sensors` [การตั้งค่า Dashboard](JonggornDashboard/README.md#api-และการตั้งค่ารันไทม์)

ชื่อ Wi‑Fi กลางใช้ภาษาไทยได้ถ้าตรงกับชื่อบนโทรศัพท์และมีขนาดไม่เกิน 32 ไบต์ใน UTF‑8 หากบอร์ดยังไม่ได้ IP ให้ดูบรรทัด `Shared Wi-Fi disconnected (reason ...)` ใน Serial Monitor รหัส 201 มักหมายถึงหาเครือข่ายไม่พบ ส่วน 202 หรือ 204 ให้ตรวจรหัสผ่านและการตั้งค่าความปลอดภัยของฮอตสปอต

เมื่อใช้ฮอตสปอต ให้ตั้ง `ESP32_URL` จาก IP ล่าสุดของบอร์ด เช่น `http://172.20.10.2` ก่อนเปิด Node หน้า Overview และ Motor Control ใช้ IP เดียวกันตามค่าเริ่มต้น ส่วน URL ที่เปิดในเบราว์เซอร์ยังเป็น `127.0.0.1:8765` หากเว็บเปิดได้แต่ขึ้นว่าขาดการเชื่อมต่อ ให้ตรวจ `<ESP32_URL>/sensors` แล้วตรวจ `http://127.0.0.1:8765/api/sensors` เพื่อดูว่าเส้นทางไหนขัดข้อง [ตั้งค่าและแก้ปัญหา Dashboard](JonggornDashboard/README.md)

สเก็ตช์จอยสติ๊กเดิมเก็บไว้ใน [legacy/joystick](legacy/joystick/joystick.ino) การติดตั้งปัจจุบันใช้เฉพาะสเก็ตช์รถ

## สถานะ Embedded Engineering Depth

| ข้อ | สิ่งที่ทำในโค้ด | หลักฐานที่ต้องเก็บบนระบบจริง |
| --- | --- | --- |
| **E1 FreeRTOS** | แยก Motor, Network และ Sensors เป็น 3 tasks ที่สื่อสารผ่าน queues | หยุดเมื่อปล่อยปุ่ม ขาดคำสั่งขับ และเริ่ม OTA |
| **E2 Interrupt-driven I/O** | จับขาขึ้นและลงของ Echo ใน ISR แล้วคำนวณระยะใน Sensor Task | เทียบระยะจริงและตรวจว่า HTTP ตอบได้เมื่อ Echo หาย |
| **E4 Reliable communication** | ESP32 ส่งข้อมูลชุดเดิมจนได้ ACK และ Gateway เก็บคิวบนดิสก์ก่อนส่ง Firebase | แสดงการส่งซ้ำเมื่อ ACK หาย และการส่งคิวหลังอินเทอร์เน็ตกลับมา |
| **E5 Security** | Gateway ใช้ HTTPS และ service-account credential ส่วนรหัส Wi‑Fi กับ OTA อยู่ใน `secrets.h` | แสดงการเขียน Firebase และตรวจเงื่อนไขเรื่องประวัติ Git ตามเกณฑ์ผู้ประเมิน |
| **E6 OTA** | ArduinoOTA พร้อม `GET /version` และการล็อกมอเตอร์ขณะอัปเดต | อัปโหลดรุ่นใหม่ผ่าน Wi‑Fi และอ่านเวอร์ชันหลังรีบูต |

การตรวจ E1, E2, E4 และ E6 ระหว่างพัฒนาใช้การจำลองบนคอมพิวเตอร์ การทดสอบบนบอร์ด การอัปโหลด OTA ผ่าน Wi‑Fi และการส่งไป Firebase จริงยังต้องยืนยัน ส่วน E3, E7 และ E8 ยังไม่ได้ทำ เกณฑ์กำหนดให้เดโมและอธิบายในรายงานกับ Q&A จึงจะนับคะแนน

### เดโม E1 FreeRTOS

| Task | Priority | หน้าที่ |
| --- | --- | --- |
| Motor | 3 | ควบคุม PWM และขา STBY ตรวจ timeout 350 ms แม้ Network Task ยังรอ HTTP อยู่ |
| Network | 2 | ดูแล HTTP, OTA และ telemetry ส่งคำสั่งผ่าน queue ขนาดหนึ่งรายการและรอผลจาก Motor Task ก่อนรับคำสั่งถัดไป |
| Sensors | 1 | อ่าน ADC, DHT และผล Echo จาก ISR แล้วอัปเดต queue ค่าล่าสุดที่ Network Task ใช้อ่าน |

เดโมโดยยกล้อให้ลอยแล้วทดสอบกดขับและปล่อยปุ่ม จากนั้นตัด Wi‑Fi ระหว่างส่งคำสั่งขับเพื่อให้เห็นว่ามอเตอร์หยุดเมื่อคำสั่งขาดช่วง 350 ms เมื่อเริ่ม OTA ให้แสดงว่าขา STBY ของไดรเวอร์ทั้งสองตัวถูกปิดก่อนเริ่มรับเฟิร์มแวร์ใหม่

### เดโม E2 วัด Echo ด้วย interrupt

วางวัตถุห่างจากเซ็นเซอร์ที่ 10 และ 30 ซม. แล้วอ่าน `distance_cm` จาก `GET /sensors` เพื่อยืนยันว่าค่าเปลี่ยนตามระยะ จากนั้นหันเซ็นเซอร์ไปยังพื้นที่ที่ไม่มีวัตถุในระยะวัด และตรวจว่า endpoint ยังตอบได้และคืนค่า `distance_cm: null` เมื่อ Echo ไม่ครบภายใน 26 ms

ISR ใช้ `micros()` บันทึกเวลาขาขึ้นและขาลงของ Echo ส่วน Sensor Task นำผลต่างเวลามาคำนวณระยะและอัปเดตค่าที่ Network Task ใช้

### เดโม E5 การเชื่อมต่อ Firebase

ตั้ง `GOOGLE_APPLICATION_CREDENTIALS` ให้ชี้ไปยังไฟล์ Service Account JSON ที่เก็บนอก repo จากนั้นเปิด Gateway ขณะเข้าถึงรถและอินเทอร์เน็ตได้ ตรวจว่าข้อมูลชุดใหม่ขึ้นที่ `telemetry/samples` และแสดงสถานะได้ในโหมด Firebase Cloud ของ Dashboard

Git ข้าม `secrets.h` และไฟล์คิว ส่วน `secrets.example.h` มีเฉพาะค่าตัวอย่าง รหัส Wi‑Fi เดิมยังอยู่ในประวัติ Git ให้เปลี่ยนรหัสที่ใช้งานจริงและตรวจเกณฑ์กับผู้ประเมินหากต้องตรวจประวัติทั้งหมด

### เดโม E6 อัปเดตเฟิร์มแวร์ผ่าน Wi-Fi

1. ใน Arduino IDE เลือกบอร์ดและ Partition Scheme ที่รองรับ OTA แล้วแฟลช `ESP32_CAR.ino` ผ่าน USB ครั้งแรก
2. ต่อคอมเข้าเครือข่ายเดียวกับรถ เปิด `/version` ที่ IP จาก Serial Monitor ให้เห็น `v1` จากนั้นถอด USB ที่ต่อกับคอมโดยให้บอร์ดยังมีไฟเลี้ยง
3. เปลี่ยน `FIRMWARE_VERSION` เป็น `v2` เลือกพอร์ตเครือข่าย `jonggorn-car` ใน Arduino IDE แล้วอัปโหลดด้วยรหัส `OTA_PASSWORD`
4. เมื่อบอร์ดอัปโหลดเสร็จและรีบูต ให้เปิด `/version` ที่ IP ของรถเพื่อยืนยันว่าเห็น `v2` หากใช้ AP ของรถ ให้ต่อ Wi‑Fi ของรถอีกครั้ง

เมื่อเริ่มอัปเดต เฟิร์มแวร์จะหยุดมอเตอร์และปิดไดรเวอร์ทั้งสองตัวจนกว่าบอร์ดจะรีบูต หากการอัปเดตล้มเหลว ให้ลองอัปโหลดใหม่หรือรีบูตบอร์ดก่อนกลับมาขับรถ
