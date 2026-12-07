# Gorn Embedded System

## Firebase SDK

Dashboard ใช้ Firebase JavaScript SDK จาก Firebase CDN เพื่อเชื่อมต่อกับ Realtime Database โดยเลือกแหล่งข้อมูล **Firebase Cloud** ที่หน้า Overview ส่วน Gateway ใช้ Firebase Admin SDK ฝั่ง Node.js เขียนข้อมูลขึ้น Cloud

ติดตั้ง dependencies ทั้งหมดจากโฟลเดอร์โปรเจกต์ที่มี `package.json`:

```bash
npm install
```

โปรเจกต์โหลด Firebase browser modules จาก CDN เมื่อเลือกแหล่งข้อมูล Firebase ส่วน `npm install` ติดตั้ง Firebase Admin SDK ที่ Gateway ใช้

### Gateway ส่งข้อมูลเข้า Firebase

`JonggornDashboard/server.mjs` อ่าน endpoint `/sensors` ของ ESP32 ทุก 2 วินาที และเขียนเหตุการณ์ไปยัง Realtime Database เมื่อมีข้อมูลครบ โดยบันทึกค่าล่าสุดไว้ที่ `telemetry/latest` และเพิ่มประวัติที่ `telemetry/history` สูงสุด 1,000 รายการ

Gateway ใช้ Firebase Admin SDK ผ่าน Service Account credential. สร้าง key จาก **Firebase Console → Project settings → Service accounts → Generate new private key** แล้วตั้ง `GOOGLE_APPLICATION_CREDENTIALS` ให้ชี้ไปยังไฟล์ JSON ก่อนเปิด Dashboard ตัวอย่าง PowerShell:

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = 'C:\secure\serviceAccountKey.json'
cd C:\path\to\Gorn-Embeded-System\JonggornDashboard
node server.mjs
```

Service Account JSON เป็น credential ลับที่มีสิทธิ์สูง ห้ามใส่ใน source code, Dashboard หรือ Git. `.gitignore` ใน root กันไฟล์ชื่อ `serviceAccount*.json` และ `*service-account*.json` แล้ว หากไฟล์ key เคยถูก commit ให้เพิกถอน key นั้นใน Google Cloud Console

Gateway ใช้เกณฑ์น้ำ 0–50 ADC, ความชื้น 40–60%, อุณหภูมิ 20–35 °C และถือว่า ultrasonic ≤3 cm เป็น `bin_full`. เมื่อค่าเซนเซอร์น้ำ/ความชื้น/อุณหภูมิอยู่นอกเกณฑ์จะบันทึก `sensor_abnormal`; เมื่อกลับมาปกติจะบันทึก `sensor_normal`. บันทึก `connection_lost` หลังอ่าน ESP32 ล้มเหลว 3 ครั้งติดต่อกัน และ `connection_restored` เมื่อกลับมาอ่านได้ ส่วน `normal_snapshot` บันทึกทุก 15 วินาทีในสถานะ `ready`.

ESP32 ต้องมี `GET /sensors` ที่ส่งตัวเลข `water_raw`, `temperature_c`, `humidity_percent`, `distance_cm` ครบทุกค่า Gateway จึงจะประเมินสถานะและเขียนประวัติได้

### โครงสร้างข้อมูลที่ Dashboard อ่าน

- `telemetry/latest` สำหรับค่าล่าสุด
- `telemetry/history` สำหรับประวัติ โดยอ่านได้สูงสุด 1,000 รายการล่าสุด

แต่ละรายการมี `timestamp`, `event`, `status`, `distance_cm`, `water_adc`, `humidity_percent`, `temperature_c` และ `abnormal_sensors`. กำหนด Firebase Realtime Database Security Rules ให้อ่าน `telemetry` ได้ตามต้องการ โดยไม่เปิด public write

# Jonggorn Bin · รถถังขยะ Mecanum

Jonggorn Bin เป็นต้นแบบรถถังขยะเคลื่อนที่ที่ใช้ ESP32 ควบคุมล้อ Mecanum และใช้กล้องช่วยจัดแนวถังให้ตรงกับตำแหน่งปล่อยของจากมือ ผู้ใช้เปิดเว็บบนคอมพิวเตอร์เพื่อดูค่าจากเซ็นเซอร์ เห็นภาพสด และสั่งรถหยุดหรือขยับได้จากหน้าจอเดียว

[คู่มือ Dashboard และการติดตั้ง](JonggornDashboard/README.md) · [โค้ดเฟิร์มแวร์และจอยสติ๊ก](https://github.com/applestz/Gorn-Embeded-System/tree/detect) · [คู่มือ hand-tracker](https://github.com/applestz/Gorn-Embeded-System/blob/detect/hand-tracker/README.md)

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

ก่อนคอมไพล์ `ESP32_CAR.ino` และ `joystick.ino` ให้คัดลอก [`secrets.example.h`](secrets.example.h) เป็น `secrets.h` ไว้ข้างไฟล์ `.ino` ของแต่ละสเก็ตช์ แล้วตั้ง `CAR_SSID` และ `CAR_PASSWORD` ให้ตรงกันทั้งสองบอร์ด รหัสผ่านต้องยาว 8–63 อักขระ Git จะข้ามไฟล์ `secrets.h` โดยอัตโนมัติ

Dashboard ส่งคำสั่ง `POST /stop` และ `POST /drive?direction=...&s=...` ส่วน `ESP32_CAR.ino` ในชุดจอยสติ๊กที่อ้างถึงใช้ `GET /stop` และ `GET /joy?x=...&y=...&r=...&s=...` ต้องใช้เฟิร์มแวร์หรือ API ที่ตรงกับ Dashboard ก่อนสั่งขับผ่านเว็บ ส่วนโหมดเซ็นเซอร์สดต้องมีปลายทาง `/sensors` ตาม [รายละเอียด API](JonggornDashboard/README.md#api-และการตั้งค่ารันไทม์)

การทดสอบซอฟต์แวร์ใช้ ESP32 จำลองและภาพทดสอบเพื่อตรวจลำดับขับ–หยุด การคาลิเบรต และการรับมือเมื่อภาพขาดช่วง ผลบนรถจริงขึ้นอยู่กับเฟิร์มแวร์ ทิศทางที่ตั้งไว้ และตำแหน่งกล้อง
