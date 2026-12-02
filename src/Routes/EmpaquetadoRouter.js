'use strict';

const router = require('express').Router();
const multer = require('multer');
const auth = require('../Controllers/AuthController');
const c = require('../Controllers/EmpaquetadoController');

// ============================================================
// 1. VALIDACIÓN DE IMÁGENES
// ============================================================

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter(req, file, cb) {
        if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
            return cb(null, true);
        }
        cb(new Error('Usa una imagen JPG, PNG o WEBP.'));
    }
}).single('imagen');

function imagen(req, res, next) {
    upload(req, res, error => {
        if (!error) return next();

        const editar = req.params.id
            ? `&editar=${encodeURIComponent(req.params.id)}`
            : '';

        return res.redirect(303, `/admin/menu/empaquetados?aviso=error_imagen${editar}`);
    });
}

// ============================================================
// 2. PERMISOS Y RUTAS
// ============================================================

router.use(auth.hasRole([
    'Administrador',
    'Jefe de cocina'
]));

router.get('/', c.listar);
router.post('/', imagen, c.crear);
router.post('/:id/editar', imagen, c.editar);
router.post('/:id/entrada', c.entrada);
router.post('/:id/estado', c.estado);
router.post('/:id/destacar', c.destacar);

module.exports = router;
