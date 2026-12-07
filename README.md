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
