# Ref: layout บนคอมของแอปแชท (ค้นเมื่อ 2026-12-15)

ใช้ประกอบการออกแบบ UX/UI บนคอม (งานแรกของ v1.x) ตัวเลข breakpoint บางตัวมาจากซอร์สโค้ด ไม่ใช่เอกสาร ข้อที่เขียนว่า "ยังไม่ยืนยัน" หาแหล่งไม่ได้

## แอปแชททั่วไป

| แอป | โครง | แผงขวา | ตอนจอแคบ |
|---|---|---|---|
| Telegram Desktop | แถบโฟลเดอร์ 72 px (ถ้าเปิด) + รายการ (260–540) + แชท (≥ 380) + คอลัมน์ที่สาม (292–392) | ดันแชทให้แคบลง จำว่าเปิดอยู่ไว้ข้ามห้องและข้ามการเปิดแอป ([window.style](https://github.com/telegramdesktop/tdesktop/blob/dev/Telegram/SourceFiles/window/window.style), [window_session_controller.cpp](https://github.com/telegramdesktop/tdesktop/blob/dev/Telegram/SourceFiles/window/window_session_controller.cpp)) | สลับ 3 → 2 → 1 คอลัมน์ตามความกว้างขั้นต่ำ |
| Telegram Web A | รายการ + แชท + แผงขวา | อยู่ข้างแชทตั้งแต่ 1275 px ต่ำกว่านั้นลอยทับ ([config.ts](https://github.com/Ajaxy/telegram-tt/blob/master/src/config.ts)) | ≤ 600 เป็นแบบมือถือ · รายการซ้ายลอยทับที่ 601–925 |
| WhatsApp Web / Mac | แถบนำทางซ้าย (Chats, Status, Channels, Communities, …) + รายการ + แชท · Mac เป็นแถบมีชื่อ ([WABetaInfo](https://wabetainfo.com/whatsapp-is-rolling-out-liquid-glass-design-for-the-mac-app/)) | Contact/Group info: สื่อ ลิงก์ เอกสาร และค้นสมาชิก ([FAQ](https://faq.whatsapp.com/842274731791640/?cms_platform=web)) · ดันหรือทับยังไม่ยืนยัน | Windows ซ่อนรายการไว้ในเมนู ([Windows Latest](https://www.windowslatest.com/2024/05/04/whatsapp-on-windows-11-gets-a-new-adaptive-ui-multi-window-and-navigation-menu/)) |
| LINE PC/Mac | เมนูซ้าย + รายการ (แท็บ ทั้งหมด/เพื่อน/กลุ่ม/OpenChat) + แชท ([help](https://help.line.me/line/smartphone/?contentId=20019380)) | ไม่มีแผงขวาที่ยืนยันได้ · โน้ตและอัลบั้มเปิดหน้าต่างแยก | ใช้หน้าต่างแยกต่อห้องแทนการยุบ ([help](https://help.line.me/line/desktop/?contentId=20005810&lang=en)) |
| Signal Desktop | แถบแท็บ (Chats, Calls, Stories, Settings) + รายการ + แชท | รายละเอียดห้อง สมาชิก สื่อ เลื่อนเข้ามาทับทั้งห้อง มีปุ่มย้อนกลับ ([ConversationPanel.scss](https://github.com/signalapp/Signal-Desktop/blob/main/stylesheets/components/ConversationPanel.scss)) | ผู้ใช้ลากรายการให้แคบจนเหลือแค่รูป 97 px ได้ |
| Messages (macOS 26) | รายการ + แชท ไม่มีแถบนำทาง | Tahoe ย้ายจาก popover มาเป็นแผงขวา: รูป ลิงก์ สมาชิก ซ่อนการแจ้งเตือน ออกจากกลุ่ม ([MacStories](https://www.macstories.net/stories/macos-26-tahoe-the-macstories-review/4)) | ยังไม่ยืนยัน |
| Messenger | ปิดแอปเดสก์ท็อป ธ.ค. 2025 และปิด messenger.com เม.ย. 2026 ([TechCrunch](https://techcrunch.com/2025/12/15/facebook-messengers-desktop-app-is-no-more/)) | — | ใช้อ้างอิงไม่ได้ |

## แอปทีม

| แอป | แถบซ้าย / รายการ | แผงขวา | thread | สมาชิก | ตอนจอแคบ |
|---|---|---|---|---|---|
| Slack | แถบ Home, DMs, Activity, Later, More · Home รวมช่องกับ DM ([help](https://slack.com/help/articles/16764236868755)) | thread เปิดด้านขวา ห้องยังอยู่ | แผงขวา · "Also send to channel" · หน้ารวม Threads ([help](https://slack.com/help/articles/115000769927)) | เปิดเมื่อกดชื่อห้อง | แท็บพับเข้า More |
| Discord | แถบ server + รายการช่อง + แชท + สมาชิก | สมาชิกเปิดค้างเป็นค่าเริ่มต้น · thread เปิดแบบแบ่งจอ | แผงขวาหรือเต็มจอ | เปิดตลอด จัดกลุ่มตาม role | ไม่ยุบ ถูกบ่นว่าหน้าต่างต้องกว้างมาก |
| Teams | แถบแอป + รายการรวมแชทกับช่อง (มีตัวกรอง Unread/Chats/Channels) ([support](https://support.microsoft.com/topic/d1036ef9-8295-41e4-848a-cb92e3431912)) | Chat details: สมาชิก ปักหมุด ลิงก์ ไฟล์ ([support](https://support.microsoft.com/en-US/teams/chat/show-chat-info-in-microsoft-teams)) | แผงขวา · Followed threads | เปิดเมื่อต้องการ | ยังไม่ยืนยัน |
| Google Chat | Home, Mentions, Starred แล้ว DM และ Spaces ในรายการเดียว | แผงขวาปรับกว้างได้ ขยายเต็มจอได้: Shared, Tasks, Threads, Members ([blog](https://workspaceupdates.googleblog.com/2025/11/updated-chat-header-navigation.html)) | แผงขวา | เปิดเมื่อต้องการ | ยังไม่ยืนยัน |
| Zulip | Views (Inbox, Mentions, …) + DM + Channels ([help](https://zulip.com/help/left-sidebar)) | รายชื่อคนอยู่ด้านขวา | topic อยู่ในแชทหลัก | เปิดค้างบนจอกว้าง | แผงขวาซ่อนต่ำกว่า 1200 แผงซ้ายซ่อนต่ำกว่า 768 เปิดอีกครั้งเป็นแผงลอยทับ ([zulip.css](https://github.com/zulip/zulip/blob/main/web/styles/zulip.css)) |

## สิ่งที่เห็นซ้ำ

1. **แถบนำทาง + รายการ + แชท เป็นแบบมาตรฐาน:** ใช้ใน WhatsApp, Signal, LINE, Slack และ Teams
2. **แผงขวามีตัวเดียว เนื้อหาเปลี่ยนตามสิ่งที่กด:** รายละเอียดห้อง สมาชิก ไฟล์ และ thread ใช้แผงเดียวกัน เปิดของใหม่แล้วแทนของเดิม ไม่มีแอปไหนซ้อนหลายชั้น
3. **พับตามความกว้าง:** แผงขวาลอยทับก่อน (Telegram Web ต่ำกว่า 1275, Zulip ต่ำกว่า 1200) จากนั้นรายการลอยทับหรือหายไป แล้วจึงกลายเป็นคอลัมน์เดียวแบบมือถือ (≤ 600–768)
4. **รายชื่อสมาชิกเปิดเมื่อต้องการ:** Slack, Teams, Google Chat และ WhatsApp ทำแบบนี้ มีแค่ Discord กับ Zulip ที่เปิดค้าง และทั้งสองตัวมีปัญหาตอนหน้าต่างแคบ
5. **ที่รวม mention:** แอปทีมทุกตัวมี (Slack Activity, Teams และ Google Chat มี Mentions, Discord มี Inbox)
6. **ของที่มีเฉพาะบนคอม:**
   - เมนูที่ขึ้นตอนเอาเมาส์ชี้ข้อความ และคลิกขวา
   - ลากไฟล์มาวาง
   - Alt+↑/↓ หรือ Ctrl+Tab สลับห้อง
   - Ctrl/Cmd+1–9 ไปห้องที่ปักหมุด
   - Ctrl/Cmd+K ค้นและสลับห้อง: แอปทีมมี แอปแชททั่วไปไม่มี
   - เปิดห้องในหน้าต่างแยก (LINE, WhatsApp, Teams, Slack)
7. **คำวิจารณ์ที่ควรเลี่ยง:**
   - Telegram Web เคยถูกบ่นเรื่องคอลัมน์แคบกลางจอที่มีที่ว่างสองข้าง ซึ่งเหมือน Null[Chat] ตอนนี้
   - Slack ถูกบ่นว่ามีที่ว่างเยอะจนเห็นข้อมูลน้อยลง
   - Discord ถูกบ่นว่าพับแผงไม่ได้
