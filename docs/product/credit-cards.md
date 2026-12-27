# Tarjetas de crédito

Una tarjeta tiene emisor, nombre, cupo opcional, **día de corte** y **día de pago**. Se puede crear, editar, desactivar y reactivar. Al registrar un gasto en Mes activo se puede asociar a una tarjeta.

## Gastos con tarjeta y disponible

Un gasto con tarjeta se descuenta del **Disponible del mes** en el momento en que se registra, como cualquier gasto sin efectivo. La app trata la compra con tarjeta como dinero ya comprometido.

## Extractos

Con el día de corte y el día de pago la app calcula, para cada tarjeta activa:

- **Extracto cerrado:** periodo del último corte, fecha de corte, fecha límite de pago y monto (suma de los gastos con esa tarjeta en el periodo).
- **Ciclo en curso:** lo gastado desde el último corte. Todavía no es un extracto: puede cambiar.

La **fecha límite de pago** es el primer día de pago posterior al corte: si el día de pago cae después del corte en el mismo mes, vence ese mes (corte el 6, pago el 16 → 16 del mismo mes); si no, vence el mes siguiente (corte el 15, pago el 4 → 4 del mes siguiente).

Las fechas son días de calendario en hora de Colombia.

**Monto congelado.** La primera vez que se consulta un extracto cerrado, la app lo guarda con su monto. Desde ahí el monto no cambia, aunque después se edite o se agregue un gasto viejo de ese periodo. Los extractos que cerraron antes de esta función no se reconstruyen.

## Pagos del extracto

En un extracto cerrado se puede **registrar un pago** con monto, fecha y una nota opcional. Se permiten varios pagos parciales hasta saldar el extracto. El pago de un extracto cubre solo sus **compras** (los consumos a una cuota): un pago mayor que el saldo pendiente de compras se rechaza ("El pago supera el saldo pendiente de compras del extracto." cuando el extracto tiene cuotas; "El pago supera el saldo pendiente del extracto.", como en v1.0, cuando no las tiene), igual que un pago a un extracto sin compras ("Este extracto no tiene consumos para pagar."). Las cuotas del extracto no se pagan con este monto; se pagan por ítem en una tarea posterior.

**Pagar el extracto no cambia el Disponible del mes.** El gasto ya se descontó al comprar; el pago solo registra que se saldó la deuda con el banco. Si el pago sale de un bolsillo, se registra aparte como retiro del bolsillo.

### Estados

| Estado | Cuándo |
|---|---|
| Sin consumos | El extracto es de $0. No admite pagos. |
| Pendiente | No se pagó nada y no venció. |
| Pago parcial | Se pagó una parte y no venció. |
| Vencido | Pasó la fecha límite sin pagar todo. |
| Pagado | Lo pagado cubre el monto del extracto. |

El historial de cada tarjeta lista sus extractos guardados, del más reciente al más antiguo, con sus pagos.

## Compras a cuotas

Una compra con tarjeta se puede registrar en **2 a 120 cuotas**, sin intereses: solo capital. Una compra a una sola cuota sigue siendo un gasto normal que se descuenta completo del mes de compra (ver "Gastos con tarjeta y disponible"); el modelo de cuotas es solo para 2 o más.

- **Registrar no toca el mes.** La compra a cuotas no es un movimiento y no cambia el Disponible; las cuotas se cobran en los extractos y el pago de cada una llega en una tarea posterior.
- **Reparto.** Cuotas iguales al peso (total ÷ cuotas, hacia abajo); la última absorbe la diferencia: $1.000.000 en 3 cuotas = $333.333 + $333.333 + $333.334.
- **Corte de cada cuota.** La cuota 1 cae en el primer corte que incluye la compra (compra el 20 de diciembre con corte el 6 → corte del 6 de enero); la cuota 2 en el corte siguiente, y así. El día de corte se ajusta al último día de meses cortos.
- **Compras en curso.** Se puede indicar cuántas cuotas ya se pagaron antes de usar la app (de 0 a cuotas − 1). Esas cuotas cuentan como pagadas, sin efecto en ningún mes ni saldo.
- **Progreso.** Cada compra muestra cuotas pagadas, restantes, el monto que falta por pagar y la próxima cuota.
- **Validaciones.** Descripción obligatoria (máximo 120 caracteres); total mayor que cero con máximo dos decimales y al menos un peso por cuota; fecha de compra no futura (día de Colombia); la tarjeta debe estar activa.
- **Corregir.** Se puede editar (reemplazo completo de los datos, con las cuotas recalculadas) o borrar mientras ninguna cuota se haya pagado en la app. Las cuotas marcadas como pagadas antes de usar la app no bloquean. Con pagos en la app la compra queda bloqueada (409).

### Extractos con cuotas

- **Qué entra.** Los extractos que se cierran desde esta versión incluyen las cuotas cuyo corte es el del extracto. Las cuotas se leen en vivo: una compra a cuotas registrada o editada después cae en su extracto, y una compra borrada sale de él. Los extractos anteriores (v1.0) quedan como estaban: mismos montos, sin cuotas.
- **Totales.** `purchasesAmount` es el monto congelado de las compras a una cuota; `installments` lista las cuotas (compra, número y total de cuotas, monto, si está pagada); `amount` es el total a pagar del mes (compras + cuotas); `paidAmount` suma los pagos de compras y las cuotas pagadas; `remainingAmount` y `status` se calculan sobre el total. Un extracto solo con cuotas no es "Sin consumos". El ciclo en curso muestra lo mismo, con las cuotas de su corte.
- **Deuda total y "estoy a paz".** Cada tarjeta trae `debt`: `totalDebt` (saldo pendiente del extracto cerrado + compras a una cuota del ciclo en curso + todas las cuotas sin pagar que no están dentro del extracto cerrado), `remainingInstallments` (cuotas sin pagar de la tarjeta) y `paidInFull`, que es verdadero cuando el extracto cerrado está pagado o no tiene consumos. Se muestran por separado: puedes haber pagado el mes y aun así tener deuda por cuotas futuras. La deuda no incluye saldos pendientes de extractos cerrados anteriores al último.

Todavía no incluido: el pago de cuotas con su fuente llega en una tarea posterior.

## Contrato HTTP

- `GET /api/credit-cards/statements/current` → por tarjeta activa, `closedStatement` (con `id`, `amount` total, `purchasesAmount`, `purchasesPaidAmount`, `installments`, `installmentsAmount`, `installmentsPaidAmount`, `paidAmount`, `remainingAmount`, `status` y `payments`), `inProgressCycle` (mismos campos de monto y cuotas) y `debt` (`totalDebt`, `remainingInstallments`, `paidInFull`). La primera consulta tras un corte guarda el extracto.
- `POST /api/credit-cards/statements/:id/payments` con `{ "amount": 40000, "paidAt": "2026-07-20", "notes": "Abono" }` → 201 con el extracto actualizado. Acepta `Idempotency-Key`: un reintento con la misma clave se guarda una sola vez. 400 por monto (mayor que cero, máximo dos decimales), fecha o nota (máximo 200 caracteres) inválidos; 404 si el extracto no existe; 409 si el pago supera el saldo pendiente de compras o el extracto no tiene compras que pagar.
- `GET /api/credit-cards/:id/statements` → `{ creditCardId, statements }`, del más reciente al más antiguo.

`status` toma los valores `PENDING`, `PARTIAL`, `PAID`, `OVERDUE` y `NO_CHARGES`.

### Compras a cuotas

Cuerpo de crear y editar: `{ "description": "Televisor", "totalAmount": 1000000, "installmentCount": 3, "purchaseDate": "2026-12-20", "installmentsPaidBefore": 0 }` (`installmentsPaidBefore` es opcional, por defecto 0). Cada compra se devuelve con `id`, `creditCardId`, los mismos campos, `paidCount`, `remainingCount`, `remainingAmount`, `nextInstallment` (`{ number, amount, cutoffDate }` o `null`) e `installments` (`id`, `number`, `amount`, `cutoffDate`, `paidBeforeTracking`, `paidAt`).

- `POST /api/credit-cards/:id/installment-purchases` → 201 con la compra. Acepta `Idempotency-Key`. 400 por datos inválidos o tarjeta inactiva; 404 si la tarjeta no existe.
- `GET /api/credit-cards/:id/installment-purchases` → `{ creditCardId, purchases }`, la más antigua primero. 404 si la tarjeta no existe.
- `PATCH /api/credit-cards/installment-purchases/:purchaseId` → 200 con la compra actualizada. 400 por datos inválidos o tarjeta inactiva, 404 ("No se encontró la compra a cuotas.") o 409 ("La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar.").
- `DELETE /api/credit-cards/installment-purchases/:purchaseId` → 204. 404 o 409 como en `PATCH`.
