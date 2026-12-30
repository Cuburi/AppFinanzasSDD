# Tarjetas de crédito

Una tarjeta tiene emisor, nombre, cupo opcional, **día de corte** y **día de pago**. Se puede crear, editar, desactivar y reactivar. Al registrar un gasto en Mes activo se puede asociar a una tarjeta.

## Gastos con tarjeta y disponible

Un gasto con tarjeta se descuenta del **Disponible del mes** en el momento en que se registra, como cualquier gasto sin efectivo. La app trata la compra con tarjeta como dinero ya comprometido.

## Repartir una compra con tarjeta entre este mes y el siguiente

Una compra con tarjeta a **una sola cuota** se puede repartir entre el mes activo y el siguiente, para aprovechar las fechas de corte y pago: se registra **un solo gasto por el monto completo** y se indica cuánto del gasto corresponde al mes siguiente y en qué subcategoría de la plantilla (solo este mes y el siguiente, nunca más meses; para más cuotas se usan las compras a cuotas).

> Estado: esta primera entrega (T1) cubre el registro, la corrección y la vista. La parte del mes siguiente queda **pendiente**; resolverla al abrir el mes siguiente ("Aplicar" o "Pagar desde un bolsillo"), mostrarla como descontada del Disponible del mes siguiente y los bloqueos (no se puede cerrar ese mes ni pagar el extracto mientras haya una parte pendiente) llegan en la siguiente entrega (T2).

- **Qué se puede repartir.** Solo gastos **sin efectivo con tarjeta** (`paymentMethod: NON_CASH` y `creditCardId`), con fecha dentro del mes activo (las reglas de siempre: mes no cerrado, tarjeta activa). Efectivo, gastos sin tarjeta y las compras a cuotas no se reparten: 400 "Solo las compras con tarjeta de crédito se pueden repartir entre este mes y el siguiente."
- **Montos.** El cuerpo del gasto acepta `split: { "nextMonthAmount": 50000, "nextSubcategoryId": "<id de subcategoría de la plantilla>" }`. La parte de este mes es el monto menos `nextMonthAmount`; **las dos partes deben ser mayores que cero** (400 "La parte del mes siguiente debe ser mayor que cero." / 400 "La parte de este mes debe ser mayor que cero: el monto del mes siguiente debe ser menor que el total de la compra."). La subcategoría debe existir y estar activa en la plantilla (404 "No se encontró la subcategoría del mes siguiente en la plantilla."): las subcategorías de un mes se crean al abrirlo, así que la del mes siguiente se guarda como referencia a la plantilla hasta que ese mes exista.
- **Este mes cuenta solo su parte.** El gasto conserva el monto completo y la tarjeta, pero el Disponible del mes, el saldo de la subcategoría del gasto y el gasto del reporte básico descuentan solo la parte de este mes.
- **El extracto no cambia.** La compra cuenta una sola vez, por su monto completo, en el extracto de su periodo (el banco la cobra junta): el resumen de gastos de la tarjeta suma el gasto tal cual.
- **Corregir mientras está pendiente.** Se puede editar el gasto (incluso cambiar el reparto o quitarlo con `split: null`; una edición que no manda `split`, por ejemplo solo la descripción, conserva el reparto si la compra sigue cumpliendo las reglas) o borrarlo (el reparto se borra con él). Si el reparto ya no está pendiente, 409 "La parte del mes siguiente ya se resolvió; no se puede cambiar el reparto." Los bloqueos de monto, fecha y tarjeta tras resolver llegan en T2.
- **Vista.** El historial de gastos (`GET /api/months/:id/expenses`) agrega `split` a las compras repartidas: `{ currentMonthAmount, nextMonthAmount, nextSubcategory: { id, name } | null, status }` (`status` empieza en `PENDING`; los demás —`APPLIED`, `POCKET`, `EXTERNAL`— los usa T2), para mostrar "$X este mes · $Y en <mes siguiente>". Sin reparto el campo no aparece.
- **Datos.** Tabla `CardPurchaseSplit` (migración aditiva `20261230000000_card_purchase_split`): un registro por gasto (borrado en cascada con el gasto), `nextMonthAmount` mayor que cero (restricción `CHECK`), subcategoría de la plantilla del mes siguiente (si se quita de la plantilla queda vacía y T2 pedirá elegir otra al resolver), estado, movimiento de resolución y fecha de resolución opcionales.

## Extractos

Con el día de corte y el día de pago la app calcula, para cada tarjeta activa:

- **Extracto cerrado:** periodo del último corte, fecha de corte, fecha límite de pago y monto (suma de los gastos con esa tarjeta en el periodo).
- **Ciclo en curso:** lo gastado desde el último corte. Todavía no es un extracto: puede cambiar.

La **fecha límite de pago** es el primer día de pago posterior al corte: si el día de pago cae después del corte en el mismo mes, vence ese mes (corte el 6, pago el 16 → 16 del mismo mes); si no, vence el mes siguiente (corte el 15, pago el 4 → 4 del mes siguiente).

Las fechas son días de calendario en hora de Colombia.

**Monto congelado.** La primera vez que se consulta un extracto cerrado, la app lo guarda con su monto. Desde ahí el monto no cambia, aunque después se edite o se agregue un gasto viejo de ese periodo. Los extractos que cerraron antes de esta función no se reconstruyen.

## Pagos del extracto

En un extracto cerrado se puede **registrar un pago** con monto, fecha y una nota opcional. Se permiten varios pagos parciales hasta saldar el extracto. El pago de un extracto cubre solo sus **compras** (los consumos a una cuota): un pago mayor que el saldo pendiente de compras se rechaza ("El pago supera el saldo pendiente de compras del extracto." cuando el extracto tiene cuotas; "El pago supera el saldo pendiente del extracto.", como en v1.0, cuando no las tiene), igual que un pago a un extracto sin compras ("Este extracto no tiene consumos para pagar."). Las cuotas del extracto no se pagan con este monto; se pagan por ítem (ver "Pagar por ítem").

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

- **Registrar no toca el mes.** La compra a cuotas no es un movimiento y no cambia el Disponible; las cuotas se cobran en los extractos y cada una se paga eligiendo su fuente (ver "Pagar por ítem").
- **Reparto.** Cuotas iguales al peso (total ÷ cuotas, hacia abajo); la última absorbe la diferencia: $1.000.000 en 3 cuotas = $333.333 + $333.333 + $333.334.
- **Corte de cada cuota.** La cuota 1 cae en el primer corte que incluye la compra (compra el 20 de diciembre con corte el 6 → corte del 6 de enero); la cuota 2 en el corte siguiente, y así. El día de corte se ajusta al último día de meses cortos.
- **Compras en curso.** Se puede indicar cuántas cuotas ya se pagaron antes de usar la app (de 0 a cuotas − 1). Esas cuotas cuentan como pagadas, sin efecto en ningún mes ni saldo.
- **Progreso.** Cada compra muestra cuotas pagadas, restantes, el monto que falta por pagar y la próxima cuota.
- **Validaciones.** Descripción obligatoria (máximo 120 caracteres); total mayor que cero con máximo dos decimales y al menos un peso por cuota; fecha de compra no futura (día de Colombia); la tarjeta debe estar activa.
- **Corregir.** Se puede editar (reemplazo completo de los datos, con las cuotas recalculadas) o borrar mientras ninguna cuota se haya pagado en la app. Las cuotas marcadas como pagadas antes de usar la app no bloquean. Con pagos en la app la compra queda bloqueada (409).

### Extractos con cuotas

- **Qué entra.** Los extractos que se cierran desde esta versión incluyen las cuotas cuyo corte es el del extracto. Las cuotas se leen en vivo: una compra a cuotas registrada o editada después cae en su extracto, y una compra borrada sale de él. Los extractos anteriores (v1.0) quedan como estaban: mismos montos, sin cuotas.
- **Totales.** `purchasesAmount` es el monto congelado de las compras a una cuota; `installments` lista las cuotas (compra, número y total de cuotas, monto, si está pagada y `paymentSource`: `CURRENT_MONTH`, `POCKET`, `EXTERNAL` o `null` si no se pagó en la app); `amount` es el total a pagar del mes (compras + cuotas); `paidAmount` suma los pagos de compras y las cuotas pagadas; `remainingAmount` y `status` se calculan sobre el total. Un extracto solo con cuotas no es "Sin consumos". El ciclo en curso muestra lo mismo, con las cuotas de su corte.
- **Deuda total y "estoy a paz".** Cada tarjeta trae `debt`: `totalDebt` (saldo pendiente del extracto cerrado + compras a una cuota del ciclo en curso + todas las cuotas sin pagar que no están dentro del extracto cerrado), `remainingInstallments` (cuotas sin pagar de la tarjeta) y `paidInFull`, que es verdadero cuando el extracto cerrado está pagado o no tiene consumos. Se muestran por separado: puedes haber pagado el mes y aun así tener deuda por cuotas futuras. La deuda no incluye saldos pendientes de extractos cerrados anteriores al último.

### Pagar por ítem

Un extracto cerrado se paga **marcando los ítems que cubre el pago**: las compras a una cuota (gastos con tarjeta del período, con casilla) y las cuotas del extracto. Cada extracto expone `purchases` (`id`, `description`, `amount`, `occurredAt`, `paid`) junto a `installments`, para que el formulario muestre las casillas. Solo las cuotas piden una **fuente**, que se elige en cada pago (la primera cuota también):

| Fuente | Efecto |
|---|---|
| `CURRENT_MONTH` + subcategoría | Registra un gasto del mes activo en esa subcategoría (no efectivo, **sin tarjeta**, para que no cuente otra vez como compra del extracto): baja el Disponible del mes y el de la subcategoría. Descripción: "Cuota 3/12 · Celular · Visa". |
| `POCKET` + bolsillo | Retira el monto del bolsillo (mismo retiro de bolsillo que existe hoy): baja el saldo del bolsillo, no el Disponible. |
| `EXTERNAL` | Marca la cuota como pagada sin cambiar ningún saldo en la app. |

- **Reglas de cada fuente.** Son las del módulo de ciclo mensual, sin cambios: mes activo y no cerrado, fecha del pago dentro del mes, subcategoría del mes, bolsillo existente y con fondos suficientes. Sus errores llegan con su estado y mensaje (por ejemplo 409 "No hay un mes activo para registrar el pago de la cuota.", 409 "Los meses cerrados no se pueden modificar.", 400 "La fecha del gasto debe estar dentro del mes vinculado.", 404 "No se encontró la subcategoría en este mes.", 409 "Fondos insuficientes para este retiro del bolsillo.").
- **Las cuotas no son opcionales.** El pago incluye **todas las cuotas sin pagar del corte del extracto** mientras el extracto las tenga; solo las compras a una cuota se pueden elegir (un pago puede cubrir algunas compras, siempre con todas las cuotas pendientes). Si falta alguna cuota pendiente se rechaza con 409 "Las cuotas de este extracto se cobran completas: incluí todas las cuotas pendientes del corte." y no cambia nada. Cuando el extracto ya no tiene cuotas sin pagar (o es un extracto v1.0), se puede pagar solo con compras. La regla se verifica dentro de la misma transacción, con los bloqueos de las cuotas del corte, así que un pago concurrente no la evade. Saldar una compra entera no cambia.
- **Compras.** Las compras marcadas se guardan como **un pago** del extracto por la suma de sus montos (sin efecto en el mes), con un vínculo por compra: una compra pagada no se puede pagar otra vez. El monto no puede superar el saldo pendiente de compras del extracto.
- **Una cuota, un movimiento.** Cada cuota pagada con mes o bolsillo crea su propio movimiento. Con un pago en la app la compra queda bloqueada (no se edita ni se borra).
- **Todo o nada.** El pago se valida y se guarda en **una sola transacción de base de datos** junto con los movimientos de fondeo (el adaptador de tarjetas reutiliza la transacción del ciclo mensual y su reintento ante conflictos de serialización). Si una cuota falla (por ejemplo, el bolsillo no tiene fondos para la segunda), no queda nada a medias: ni cuotas marcadas, ni pagos, ni movimientos.
- **Fecha del pago.** `paidAt` no puede ser posterior a hoy en Colombia: 400 "La fecha del pago no puede ser futura." (aplica al pago por ítem y a saldar la compra).
- **Gasto de una compra ya pagada.** Un gasto con tarjeta cubierto por un pago del extracto (tiene vínculo de pago) no se puede borrar: 409 "Esta compra ya se pagó en un extracto de la tarjeta; no se puede borrar." Tampoco se puede cambiar su monto, fecha ni tarjeta: 409 "Esta compra ya se pagó en un extracto de la tarjeta; no se puede cambiar el monto, la fecha ni la tarjeta." Descripción y subcategoría se siguen pudiendo editar. Lo valida el ciclo mensual (`DELETE`/`PATCH /api/months/:id/expenses/:expenseId`) consultando el vínculo desde su propio adaptador.
- **Movimiento de fondeo sin tarjeta.** A ese gasto tampoco se le puede asignar una tarjeta (409 "Este movimiento pagó cuotas de una tarjeta de crédito; no se le puede asignar una tarjeta."): con tarjeta volvería a contarse como compra en un extracto.
- **Movimiento de fondeo de una cuota.** El gasto del mes que pagó una o más cuotas (fuente `CURRENT_MONTH`, incluido el de saldar la compra) no se puede borrar ni cambiar su monto o fecha: 409 "Este movimiento pagó cuotas de una tarjeta de crédito; no se puede borrar ni cambiar el monto o la fecha." (descripción y subcategoría sí se editan). El retiro de bolsillo de una cuota (`POCKET`) no tiene comandos de borrado ni edición en la app, así que ya queda protegido.
- **Idempotencia y errores del ciclo mensual.** Las respuestas de validación y pertenencia (400/404 del extracto o la compra, 409 de "ya pagada") se guardan para la `Idempotency-Key`. Los errores que dependen de estado fuera del extracto (sin mes activo o cerrado, fondos insuficientes en el bolsillo, bolsillo inactivo o inexistente, fecha fuera del mes, subcategoría inexistente) se responden con su estado y mensaje pero **no se guardan**: la clave se libera y un reintento con la misma clave vuelve a ejecutarse cuando el usuario arregla el estado.

### Saldar una compra

Un botón paga **todo lo que falta** de una compra a cuotas, con una sola fuente (misma elección que una cuota). Con mes o bolsillo se crea **un solo movimiento por el total restante** ("Saldo de compra · Celular · Visa (cuotas 2 a 4)"; si las cuotas pendientes no son seguidas se listan: "cuotas 1, 3"); todas las cuotas pendientes quedan pagadas con ese movimiento. Si no queda nada por pagar se rechaza (409).

## En la app

- **Mes activo.** Al elegir una tarjeta, el formulario de gasto muestra "Cuotas" (1 por defecto). Con 1 se registra el gasto como siempre. Con 2 o más se registra una compra a cuotas en esa tarjeta (descripción obligatoria, fecha de compra = fecha del gasto) en lugar de un gasto: no toca el mes ni el Disponible y el mensaje indica dónde verla y pagarla.
- **Tarjetas de crédito.** Cada tarjeta muestra "Deuda total" y "A paz y salvo con el extracto" por separado. El extracto cerrado lista aparte sus compras a una cuota y sus cuotas, con totales y su estado (las cuotas pagadas indican la fuente). "Registrar pago" abre casillas con los ítems sin pagar; cada cuota marcada pide su fuente (mes actual + subcategoría, bolsillo o externo), y la fecha del pago no puede ser futura. Un extracto sin `purchases` (servidor anterior) conserva el formulario por monto, limitado al saldo pendiente de compras.
- **Compras a cuotas.** Por tarjeta activa: registrar (con "cuotas ya pagadas" para compras en curso), progreso ("3 de 12 pagadas"), lo que falta, la próxima cuota con su corte, editar y borrar solo mientras no haya pagos en la app, y "Saldar compra" con la fuente a elegir.

## Contrato HTTP

- `GET /api/credit-cards/statements/current` → por tarjeta activa, `closedStatement` (con `id`, `amount` total, `purchases`, `purchasesAmount`, `purchasesPaidAmount`, `installments`, `installmentsAmount`, `installmentsPaidAmount`, `paidAmount`, `remainingAmount`, `status` y `payments`), `inProgressCycle` (mismos campos de monto y cuotas) y `debt` (`totalDebt`, `remainingInstallments`, `paidInFull`). La primera consulta tras un corte guarda el extracto.
- `POST /api/credit-cards/statements/:id/payments` con `{ "amount": 40000, "paidAt": "2026-07-20", "notes": "Abono" }` → 201 con el extracto actualizado. Acepta `Idempotency-Key`: un reintento con la misma clave se guarda una sola vez. 400 por monto (mayor que cero, máximo dos decimales), fecha o nota (máximo 200 caracteres) inválidos; 404 si el extracto no existe; 409 si el pago supera el saldo pendiente de compras o el extracto no tiene compras que pagar.
- `GET /api/credit-cards/:id/statements` → `{ creditCardId, statements }`, del más reciente al más antiguo.

- `POST /api/credit-cards/statements/:id/item-payments` → 201 con el extracto actualizado (mismos campos, con `purchases` marcadas como pagadas). Acepta `Idempotency-Key`: un reintento con la misma clave se guarda una sola vez; un fallo inesperado devuelve 500 (se registra en el log del servidor) y no se guarda para la clave, y los errores del ciclo mensual no se guardan para la clave (ver "Idempotencia y errores del ciclo mensual"). Cuerpo:

  ```json
  {
    "paidAt": "2026-12-20",
    "purchaseMovementIds": ["<id de un gasto con tarjeta del extracto>"],
    "installments": [
      { "installmentId": "<id>", "source": { "type": "CURRENT_MONTH", "subcategoryId": "<id de subcategoría del mes>" } },
      { "installmentId": "<id>", "source": { "type": "POCKET", "pocketId": "<id>" } },
      { "installmentId": "<id>", "source": { "type": "EXTERNAL" } }
    ]
  }
  ```

  `purchaseMovementIds` e `installments` son opcionales, pero debe haber al menos un ítem, e `installments` debe traer todas las cuotas sin pagar del extracto cuando las hay. 400 por fecha o fuente inválidas, fecha futura ("La fecha del pago no puede ser futura."), sin ítems ("Selecciona al menos una compra o una cuota para pagar."), ítems repetidos, una compra o cuota que no pertenece al extracto ("La compra seleccionada no pertenece a este extracto." / "La cuota seleccionada no pertenece a este extracto."; un extracto v1.0 no tiene cuotas) o por una regla del ciclo mensual (400); 404 si el extracto no existe o por una regla del ciclo mensual (subcategoría o bolsillo inexistente); 409 si la compra o cuota ya está pagada ("La compra seleccionada ya está pagada." / "La cuota seleccionada ya está pagada."), si falta alguna cuota pendiente del extracto ("Las cuotas de este extracto se cobran completas: incluí todas las cuotas pendientes del corte."; se guarda para la `Idempotency-Key` como las demás validaciones), si las compras superan el saldo pendiente ("El pago supera el saldo pendiente de compras del extracto.") o por una regla del ciclo mensual (sin mes activo, mes cerrado, fondos insuficientes).
- `POST /api/credit-cards/installment-purchases/:id/payoff` con `{ "paidAt": "2026-12-20", "source": { "type": "POCKET", "pocketId": "<id>" } }` → 200 con la compra (vista de compras a cuotas). Acepta `Idempotency-Key` (mismas reglas que el pago por ítem). 400 por fecha o fuente inválidas o fecha futura; 404 ("No se encontró la compra a cuotas.") o por una regla del ciclo mensual; 409 si no queda nada por pagar ("La compra no tiene cuotas pendientes por pagar.") o por una regla del ciclo mensual.

`status` toma los valores `PENDING`, `PARTIAL`, `PAID`, `OVERDUE` y `NO_CHARGES`.

### Compras a cuotas

Cuerpo de crear y editar: `{ "description": "Televisor", "totalAmount": 1000000, "installmentCount": 3, "purchaseDate": "2026-12-20", "installmentsPaidBefore": 0 }` (`installmentsPaidBefore` es opcional, por defecto 0). Cada compra se devuelve con `id`, `creditCardId`, los mismos campos, `paidCount`, `remainingCount`, `remainingAmount`, `nextInstallment` (`{ number, amount, cutoffDate }` o `null`) e `installments` (`id`, `number`, `amount`, `cutoffDate`, `paidBeforeTracking`, `paidAt`, `paymentSource`).

- `POST /api/credit-cards/:id/installment-purchases` → 201 con la compra. Acepta `Idempotency-Key`. 400 por datos inválidos o tarjeta inactiva; 404 si la tarjeta no existe.
- `GET /api/credit-cards/:id/installment-purchases` → `{ creditCardId, purchases }`, la más antigua primero. 404 si la tarjeta no existe.
- `PATCH /api/credit-cards/installment-purchases/:purchaseId` → 200 con la compra actualizada. 400 por datos inválidos o tarjeta inactiva, 404 ("No se encontró la compra a cuotas.") o 409 ("La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar.").
- `DELETE /api/credit-cards/installment-purchases/:purchaseId` → 204. 404 o 409 como en `PATCH`.
