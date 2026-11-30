# Panduan deployment produksi Lapak Kue Assyifa

Workflow produksi tersedia di `.github/workflows/production-deploy.yml`. Workflow **tidak berjalan saat merge/push**. Workflow hanya dapat dijalankan manual dari GitHub Actions. Frontend dan backend memiliki gerbang persetujuan masing-masing.

## 1. Pengaturan wajib sebelum penggunaan pertama

### A. Buat gerbang persetujuan produksi

1. Buka repository → **Settings → Environments**.
2. Pastikan environment `github-pages` tersedia (biasanya dibuat saat Pages pertama kali dideploy). Aktifkan **Required reviewers** dan pilih akun pemilik.
3. Buat environment bernama tepat `production`. Aktifkan **Required reviewers** dan pilih akun pemilik. Aktifkan **Prevent self-review** bila tersedia.
4. Simpan pengaturan.

PENTING: frontend menunggu persetujuan environment `github-pages`; backend menunggu persetujuan environment `production`. Atur reviewer pada keduanya sebelum menjalankan workflow. Tanpa aturan reviewer, GitHub dapat melewati jeda persetujuan.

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
5. Jika frontend dipilih, job menunggu persetujuan reviewer environment `github-pages`.
6. Jika GAS dipilih, job menunggu persetujuan reviewer environment `production`.
7. Reviewer memeriksa run dan menekan **Approve and deploy** pada target yang dipilih. Baru setelah disetujui, target tersebut diterapkan.

Frontend dan backend dipisahkan: perubahan frontend PR #68 hanya memerlukan `deploy_frontend=true`; jangan aktifkan deploy GAS untuk PR tersebut.

## 3. Batas keselamatan

- Merge ke `main` tidak otomatis menerapkan produksi.
- Workflow ini tidak dipicu oleh push atau merge.
- Validasi otomatis berjalan sebelum gerbang persetujuan.
- Deployment GAS menggunakan Script ID dan deployment ID yang disimpan sebagai environment secrets.
- Workflow memperbarui file `code.gs` pada project GAS yang ditentukan; pastikan Script ID benar sebelum memberi persetujuan.
- Jika secrets belum disiapkan atau salah, job GAS akan gagal dan tidak akan melakukan deployment yang berhasil.
- Perubahan pada pengaturan Environment dan Pages tetap harus dilakukan manual oleh pemilik repository satu kali. Pastikan reviewer aktif di environment `github-pages` dan `production`. Workflow tidak dapat mengaktifkan proteksi reviewer atau mengganti sumber Pages dari dalam repository.
