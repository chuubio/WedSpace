const express = require('express');
const { Op } = require('sequelize');
const { Project, Design, Decoration } = require('../models');
const { authWajib } = require('../middleware/auth');
const { filterKatalogAkses } = require('../services/dekorasiAuth');

const router = express.Router();

router.get('/', authWajib, async (req, res) => {
  const whereProyek = req.user.role === 'admin' ? {} : { user_id: req.user.id };
  const proyek = await Project.findAll({ where: whereProyek, attributes: ['id'], include: [{ model: Design, attributes: ['id'] }] });
  const total_proyek = proyek.length;
  const rancangan_tersimpan = proyek.reduce((s, p) => s + (p.Designs || []).length, 0);

  // Hitung hanya dekorasi yang memang berhak diakses oleh pengguna (tidak membocorkan jumlah dekorasi privat WO lain)
  const whereDekorasi =
    req.user.role === 'admin'
      ? { [Op.and]: [...filterKatalogAkses(req.user)] }
      : { [Op.and]: [...filterKatalogAkses(req.user), { is_active: true }] };
  const dekorasi_tersedia = await Decoration.count({ where: whereDekorasi });

  return res.json({ data: { total_proyek, rancangan_tersimpan, dekorasi_tersedia } });
});

module.exports = router;
