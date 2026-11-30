# Panduan deployment produksi Lapak Kue Assyifa

Workflow produksi tersedia di `.github/workflows/production-deploy.yml`. Workflow **tidak berjalan saat merge/push**. Workflow hanya dapat dijalankan manual dari GitHub Actions dan menunggu persetujuan environment `production`.

## 1. Pengaturan wajib sebelum penggunaan pertama

### A. Buat gerbang persetujuan produksi

1. Buka repository → **Settings → Environments**.
2. Buat environment bernama tepat `production`.
3. Aktifkan **Required reviewers** dan pilih akun pemilik yang akan menyetujui deployment.
4. Aktifkan **Prevent self-review** bila tersedia.
5. Simpan pengaturan.

PENTING: workflow memakai environment ini sebagai gerbang. Jangan menjalankan workflow sebelum Required reviewers sudah aktif. Tanpa aturan reviewer, GitHub dapat melewati jeda persetujuan.

### B. Atur GitHub Pages

1. Buka repository → **Settings → Pages**.
2. Pada **Build and deployment → Source**, pilih **GitHub Actions**.
3. Jangan menjalankan deployment sebelum perubahan Source tersimpan.

Workflow hanya menerbitkan file frontend yang diperlukan (HTML, JS, CSS, konfigurasi frontend, manifest, worker, dan ikon). File backend `code.gs`, konfigurasi TESTING, serta folder tests/docs tidak dimasukkan ke artifact Pages.

### C. Siapkan secrets untuk GAS produksi (hanya bila ingin deploy backend otomatis)

Di **Settings → Environments → production → Environment secrets**, tambahkan (environment ini digunakan oleh job deploy GAS):

- `GAS_PRODUCTION_SCRIPT_ID`: Script ID project GAS produksi.
- `GAS_PRODUCTION_DEPLOYMENT_ID`: ID deployment Web App produksi yang sudah digunakan.
- `GAS_PRODUCTION_CLASPRC_JSON`: isi autentikasi `.clasprc.json` akun Google yang berwenang mengedit project produksi.

Jangan menaruh nilai secret di repository, issue, PR, atau chat. Jangan memakai ID atau kredensial TESTING untuk produksi. Jangan membuat deployment baru; workflow memperbarui deployment ID yang diberikan.

## 2. Cara menjalankan dengan persetujuan

1. Buka tab **Actions** → **Lapak Kue - Deploy Production (Approval Required)**.
2. Pilih **Run workflow** pada branch `main`.
3. Pilih target:
   - `deploy_frontend = true` untuk memperbarui GitHub Pages.
   - `deploy_gas = false` secara default. Ubah ke `true` hanya bila perubahan backend memang sudah ditinjau dan disetujui.
4. Jalankan workflow. Pemeriksaan sintaks dan regression test dilakukan lebih dahulu.
5. Job **Wait for production approval** akan menunggu reviewer environment `production`.
6. Reviewer memeriksa run dan menekan **Approve and deploy**. Baru setelah disetujui, job deploy yang dipilih berjalan.

Frontend dan backend dipisahkan: perubahan frontend PR #68 hanya memerlukan `deploy_frontend=true`; jangan aktifkan deploy GAS untuk PR tersebut.

## 3. Batas keselamatan

- Merge ke `main` tidak otomatis menerapkan produksi.
- Workflow ini tidak dipicu oleh push atau merge.
- Validasi otomatis berjalan sebelum gerbang persetujuan.
- Deployment GAS menggunakan Script ID dan deployment ID yang disimpan sebagai environment secrets.
- Workflow memperbarui file `code.gs` pada project GAS yang ditentukan; pastikan Script ID benar sebelum memberi persetujuan.
- Jika secrets belum disiapkan atau salah, job GAS akan gagal dan tidak akan melakukan deployment yang berhasil.
- Perubahan pada pengaturan Environment dan Pages tetap harus dilakukan manual oleh pemilik repository satu kali. Pastikan reviewer aktif di environment `github-pages` dan `production`. Workflow tidak dapat mengaktifkan proteksi reviewer atau mengganti sumber Pages dari dalam repository.
