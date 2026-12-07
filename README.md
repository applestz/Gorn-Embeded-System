# Gorn Embedded System

## Firebase SDK

Dashboard ใช้ Firebase JavaScript SDK จาก Firebase CDN เพื่อเชื่อมต่อกับ Realtime Database โดยเลือกแหล่งข้อมูล **Firebase Cloud** ที่หน้า Overview ส่วน Gateway ใช้ Firebase Admin SDK ฝั่ง Node.js เขียนข้อมูลขึ้น Cloud

ติดตั้ง dependencies ทั้งหมดจากโฟลเดอร์โปรเจกต์ที่มี `package.json`:

```bash
npm install
```

โปรเจกต์โหลด Firebase browser modules จาก CDN เมื่อเลือกแหล่งข้อมูล Firebase ส่วน `npm install` ติดตั้ง Firebase Admin SDK ที่ Gateway ใช้

### Gateway ส่งข้อมูลเข้า Firebase

`JonggornDashboard/server.mjs` ดึงข้อมูลจาก ESP32 ทุก 2 วินาทีและเก็บลงคิวบนดิสก์ก่อนส่งเข้า Realtime Database เหตุการณ์ล่าสุดอยู่ที่ `telemetry/latest` และประวัติเหตุการณ์อยู่ที่ `telemetry/history` สูงสุด 1,000 รายการ

Gateway ใช้ Firebase Admin SDK ผ่าน Service Account credential. สร้าง key จาก **Firebase Console → Project settings → Service accounts → Generate new private key** แล้วตั้ง `GOOGLE_APPLICATION_CREDENTIALS` ให้ชี้ไปยังไฟล์ JSON ก่อนเปิด Dashboard ตัวอย่าง PowerShell:

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = 'C:\secure\serviceAccountKey.json'
cd C:\path\to\Gorn-Embeded-System\JonggornDashboard
node server.mjs
```

Service Account JSON เป็น credential ลับที่มีสิทธิ์สูง ห้ามใส่ใน source code, Dashboard หรือ Git. `.gitignore` ใน root กันไฟล์ชื่อ `serviceAccount*.json` และ `*service-account*.json` แล้ว หากไฟล์ key เคยถูก commit ให้เพิกถอน key นั้นใน Google Cloud Console

Gateway ใช้เกณฑ์น้ำ 0–50 ADC, ความชื้น 40–60%, อุณหภูมิ 20–35 °C และถือว่า ultrasonic ≤3 cm เป็น `bin_full`. เมื่อค่าเซนเซอร์น้ำ/ความชื้น/อุณหภูมิอยู่นอกเกณฑ์จะบันทึก `sensor_abnormal`; เมื่อกลับมาปกติจะบันทึก `sensor_normal`. บันทึก `connection_lost` หลังอ่าน ESP32 ล้มเหลว 3 ครั้งติดต่อกัน และ `connection_restored` เมื่อกลับมาอ่านได้ ส่วน `normal_snapshot` บันทึกทุก 15 วินาทีในสถานะ `ready`.

หน้า Overview แบบสดอ่าน `GET /sensors` ส่วนการบันทึกแบบมี ACK ใช้เส้นทางด้านล่าง Gateway ประเมินสถานะและเขียนเหตุการณ์เมื่อมีค่าตัวเลขครบทั้ง `water_raw`, `temperature_c`, `humidity_percent` และ `distance_cm`

### โครงสร้างข้อมูลที่ Dashboard อ่าน

- `telemetry/latest` สำหรับค่าล่าสุด
- `telemetry/history` สำหรับประวัติ โดยอ่านได้สูงสุด 1,000 รายการล่าสุด
- `telemetry/samples` สำหรับข้อมูลแต่ละชุดที่รับจาก ESP32 พร้อม `sample_id` เก็บล่าสุดได้ 2,048 ชุด

รายการเหตุการณ์มี `timestamp`, `event`, `status`, `distance_cm`, `water_adc`, `humidity_percent`, `temperature_c` และ `abnormal_sensors` ส่วนข้อมูลใน `telemetry/samples` ใช้ชื่อฟิลด์จาก ESP32 และเพิ่ม `sample_id` กับ `timestamp` กำหนด Firebase Realtime Database Security Rules ให้อ่าน `telemetry` ได้ตามต้องการ โดยไม่เปิด public write

### เดโม E4 การส่งซ้ำและเก็บข้อมูลรอส่ง

1. ต่อคอมเข้ากับ Wi‑Fi ของรถ ก่อนเปิด Gateway ให้เรียก `GET /telemetry/pending` ที่ `192.168.4.1` สองครั้ง จะเห็น `sample_id` และค่าชุดเดิม จากนั้นเปิด Gateway เมื่อเก็บข้อมูลลงดิสก์แล้วจะส่ง `POST /telemetry/ack?id=<sample_id>` ให้ ESP32 ส่งชุดถัดไป
2. ตัดเฉพาะอินเทอร์เน็ตของ Gateway โดยให้ Gateway ยังติดต่อ ESP32 ได้ ดู `JonggornDashboard/telemetry-queue.jsonl` เพื่อยืนยันว่ามีข้อมูลสะสมและ Gateway ยังตอบ ACK ได้
3. ต่ออินเทอร์เน็ตกลับ ดูข้อมูลใน `telemetry/samples` และตรวจว่าคิวลดลงหลัง Firebase ยืนยัน ID เดิมจะเขียนทับที่เดิมถ้าต้องส่งซ้ำ

ESP32 เก็บข้อมูลที่รอ ACK หนึ่งชุดใน RAM คิวของ Gateway ใช้ต่อได้หลังปิดเปิดโปรแกรม เก็บได้สูงสุด 2,048 รายการ เมื่อเต็ม Gateway จะรอจนมีพื้นที่ก่อนตอบ ACK ใช้ Gateway หนึ่งโปรเซสต่อคิว หรือกำหนดไฟล์แยกผ่าน `ESP32_TELEMETRY_QUEUE`

# Jonggorn Bin · รถถังขยะ Mecanum

Jonggorn Bin เป็นต้นแบบรถถังขยะเคลื่อนที่ที่ใช้ ESP32 ควบคุมล้อ Mecanum และใช้กล้องช่วยจัดแนวถังให้ตรงกับตำแหน่งปล่อยของจากมือ ผู้ใช้เปิดเว็บบนคอมพิวเตอร์เพื่อดูค่าจากเซ็นเซอร์ เห็นภาพสด และสั่งรถหยุดหรือขยับได้จากหน้าจอเดียว

[คู่มือ Dashboard และการติดตั้ง](JonggornDashboard/README.md) · [เฟิร์มแวร์รถ ESP32](ESP32_CAR.ino) · [คู่มือ hand-tracker](hand-tracker/README.md)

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
    Server <-->|เซ็นเซอร์และคำสั่งขับ| ESP[ESP32]
    ESP --> Wheels[รถล้อ Mecanum]
    Server <-->|ภาพที่วาดผลตรวจจับแล้ว| Detection[Python และ hand-tracker]
    USB[กล้อง USB] --> Detection
    Network[กล้องเครือข่าย] -->|ภาพ JPEG หรือ MJPEG| User
```

- Node.js ทำหน้าที่เป็นตัวกลาง หน้าเว็บเรียก API บนเครื่องเดียวกัน แล้วเซิร์ฟเวอร์ส่งต่อคำขอที่ต้องคุยกับ ESP32
- Python รันการตรวจจับบนเครื่องที่เสียบกล้อง USB และส่งภาพพร้อมพิกัดกลับให้เว็บ การใช้กล้องเครือข่ายใน Dashboard ใช้สำหรับดูภาพ
- ประวัติเซ็นเซอร์เก็บใน `localStorage` ของเบราว์เซอร์แต่ละเครื่อง ระบบเปิดที่ `127.0.0.1` โดยค่าเริ่มต้น

## เริ่มทดลอง

1. ใช้ Windows ที่มี Node.js 20 ขึ้นไป เปิด [โฟลเดอร์ JonggornDashboard](JonggornDashboard/) แล้วดับเบิลคลิก `Start Dashboard.cmd` หรือรัน `node server.mjs` จากโฟลเดอร์นั้น
2. เปิด [Dashboard](http://127.0.0.1:8765/) แล้วเลือก **ข้อมูลตัวอย่าง** ใน Overview เพื่อทดลองหน้าเว็บก่อนเชื่อมอุปกรณ์
3. ถ้าต้องการใช้การตรวจจับ ให้ติดตั้ง Python และโมเดลตาม [คู่มือ Dashboard](JonggornDashboard/README.md) แล้วเปิด **Camera → กล้อง USB พร้อมตรวจจับ**

### ก่อนเชื่อมต่อรถจริง

สำหรับ Arduino IDE ให้เปิด `ESP32_CAR.ino` จากโฟลเดอร์ชื่อ `ESP32_CAR` แล้ววาง `secrets.h` ไว้ข้างสเก็ตช์ ใช้ [`secrets.example.h`](secrets.example.h) เป็นตัวอย่างในการตั้ง `CAR_SSID`, `CAR_PASSWORD` และ `OTA_PASSWORD` รหัส Wi-Fi ต้องยาว 8–63 อักขระ ให้ตั้งรหัส OTA แยกจากรหัส Wi-Fi โดย Git จะข้ามไฟล์ `secrets.h` โดยอัตโนมัติ

ควบคุมรถได้จากหน้าเว็บที่ `http://192.168.4.1/` หรือจาก Dashboard ทั้งสองทางใช้ `POST /stop` และ `POST /drive?direction=...&s=...` และอ่านเซ็นเซอร์จาก `GET /sensors` [รายละเอียด API](JonggornDashboard/README.md#api-และการตั้งค่ารันไทม์)

การทดสอบซอฟต์แวร์ใช้ ESP32 จำลองและภาพทดสอบเพื่อตรวจลำดับขับ–หยุด การคาลิเบรต และการรับมือเมื่อภาพขาดช่วง ผลบนรถจริงขึ้นอยู่กับเฟิร์มแวร์ ทิศทางที่ตั้งไว้ และตำแหน่งกล้อง

### เดโม E1 FreeRTOS

| Task | Priority | หน้าที่ |
| --- | --- | --- |
| Motor | 3 | ควบคุม PWM และขา STBY ตรวจ timeout 350 ms แม้ Network Task ยังรอ HTTP อยู่ |
| Network | 2 | ดูแล HTTP, OTA และ telemetry ส่งคำสั่งผ่าน queue ขนาดหนึ่งรายการและรอผลจาก Motor Task ก่อนรับคำสั่งถัดไป |
| Sensors | 1 | อ่าน ADC, DHT และผล Echo จาก ISR แล้วอัปเดต queue ค่าล่าสุดที่ Network Task ใช้อ่าน |

เดโมโดยยกล้อให้ลอยแล้วทดสอบกดขับและปล่อยปุ่ม จากนั้นตัด Wi‑Fi ระหว่างส่งคำสั่งขับเพื่อให้เห็นว่ามอเตอร์หยุดเมื่อคำสั่งขาดช่วง 350 ms เมื่อเริ่ม OTA ให้แสดงว่าขา STBY ของไดรเวอร์ทั้งสองตัวถูกปิดก่อนเริ่มรับเฟิร์มแวร์ใหม่

### เดโม E6 อัปเดตเฟิร์มแวร์ผ่าน Wi-Fi

1. ใน Arduino IDE เลือกบอร์ดและ Partition Scheme ที่รองรับ OTA แล้วแฟลช `ESP32_CAR.ino` ผ่าน USB ครั้งแรก
2. ต่อคอมเข้ากับ Wi-Fi ของรถ เปิด `http://192.168.4.1/version` ให้เห็น `v1` จากนั้นถอด USB ที่ต่อกับคอมโดยให้บอร์ดยังมีไฟเลี้ยง
3. เปลี่ยน `FIRMWARE_VERSION` เป็น `v2` เลือกพอร์ตเครือข่าย `jonggorn-car` ใน Arduino IDE แล้วอัปโหลดด้วยรหัส `OTA_PASSWORD`
4. เมื่อบอร์ดอัปโหลดเสร็จและรีบูต ให้ต่อ Wi-Fi ของรถอีกครั้งแล้วเปิด `/version` เพื่อยืนยันว่าเห็น `v2`

เมื่อเริ่มอัปเดต เฟิร์มแวร์จะหยุดมอเตอร์และปิดไดรเวอร์ทั้งสองตัวจนกว่าบอร์ดจะรีบูต หากการอัปเดตล้มเหลว ให้ลองอัปโหลดใหม่หรือรีบูตบอร์ดก่อนกลับมาขับรถ
