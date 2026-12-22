# Bike Bill – Bike repairing shop ka bill app

Phone pe app jaisa chalta hai (PWA). Login, parts catalog, GST bill, purane bills, print/PDF aur WhatsApp share.
Har dukan wala apna account banata hai aur sirf apna data dekhta hai.

## Setup (ek baar, ~10 minute)

### 1. Firebase project banao (free)
1. https://console.firebase.google.com par jao, **Add project** dabao, naam do (jaise `bike-bill`). Google Analytics band kar sakte ho.
2. **Build → Authentication → Get started → Email/Password** ko **Enable** karo.
3. **Build → Firestore Database → Create database** → location `asia-south1 (Mumbai)` → **Production mode**.
4. Firestore ke **Rules** tab me `firestore.rules` file ka poora text paste karke **Publish** karo.
5. **Project settings (gear icon) → Your apps → `</>` (Web)** → app register karo → jo `firebaseConfig` dikhe use copy karo.
6. Is folder ki `firebase-config.js` file me wo values paste karo.

### 2. GitHub pe daalo
1. GitHub pe naya repository banao (jaise `bike-bill`), saari files upload karo (zip kholkar sab files, folder nahi).
2. Repository **Settings → Pages → Branch: main, folder: / (root)** → Save.
3. 1-2 minute baad link milega: `https://aapka-username.github.io/bike-bill/`

### 3. Firebase me apna link allow karo (zaroori)
Firebase → **Authentication → Settings → Authorized domains → Add domain** → `aapka-username.github.io` daalo.
Ye nahi kiya to login nahi chalega.

### 4. Phone me install karo
- **Android (Chrome):** link kholo → menu (⋮) → **Install app** / **Add to Home screen**
- **iPhone (Safari):** link kholo → Share → **Add to Home Screen**

## Use kaise karein
1. Pehli baar **Naya account banao** → email + password.
2. **Settings** me dukan ka naam, address, phone, GSTIN, default GST % bharo.
3. **Parts** me parts aur rate jodo (ya "Aam parts jodo" dabao).
4. **Naya Bill**: part ka naam type karo, rate aur GST apne aap aa jayega. Naya part likha to bill save hote hi catalog me chala jayega.
5. Labour/work charge alag se jodo. Total, CGST, SGST aur "amount in words" apne aap banta hai.
6. Bill save hone par **Print / PDF** (print screen me "Save as PDF" chuno) ya **WhatsApp** se bhejo.
7. **Bills** tab me purane bills dhundo, dekho, edit ya delete karo. Aaj aur is mahine ka total bhi dikhta hai.

## Dhyan rakhne ki baatein
- **Rate GST ke bina** daalo. App GST upar se jodta hai (CGST + SGST barabar).
- Discount GST jodne ke baad ke total me se kata jata hai.
- Dusre dukan wale ko bas link do, wo apna account banayega. Alag-alag dukan ka data alag rehta hai.
- Ek hi dukan ke kayi phone: sab me same email/password se login karo.
- Internet na ho tab bhi app khulta hai aur bill ban sakte hain; net aate hi sync ho jata hai.
- Free Firebase plan chhoti dukan ke liye kaafi hai.
- GST rates sarkar badalti rehti hai. Apne CA se confirm karke default rate set karo.
