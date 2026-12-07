# Gorn Embedded System

## Firebase SDK

Dashboard ใช้ Firebase JavaScript SDK เพื่อเชื่อมต่อกับ Firebase Realtime Database โดยเลือกแหล่งข้อมูล **Firebase Cloud** ที่หน้า Overview

ติดตั้ง SDK จากโฟลเดอร์โปรเจกต์ที่มี `package.json`:

```bash
npm install firebase
```

โปรเจกต์ปัจจุบันโหลด Firebase browser modules จาก Firebase CDN เมื่อเลือกแหล่งข้อมูล Firebase จึงไม่ต้อง build หน้าเว็บด้วย bundler เพิ่ม ส่วน dependency ใน `package.json` ใช้สำหรับการพัฒนาหรือต่อยอดแบบ npm ในภายหลัง

ข้อมูลที่ Dashboard อ่าน:

- `telemetry/latest` สำหรับค่าล่าสุด
- `telemetry/history` สำหรับประวัติ โดยอ่านได้สูงสุด 1,000 รายการล่าสุด

แต่ละรายการในประวัติควรมี `timestamp`, `event`, `distance_cm`, `water_adc`, `humidity_percent` และ `temperature_c` กำหนด Firebase Realtime Database Security Rules ให้สิทธิ์อ่านข้อมูลตามที่ต้องการก่อนใช้งาน Dashboard
