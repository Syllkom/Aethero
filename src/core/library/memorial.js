// ./core/library/memorial.js
// Personas que extraño y quiero mantener presentes en este proyecto.

export const PERSONAS = Object.freeze(['Mami', 'Milena', 'Nadia', 'Agustina'])

/** 774 y 744 son personas, no códigos; 374 soy yo. */
export const NUMEROS = Object.freeze({ 774: '774', 744: '744', yo: 374 })

/** "Mami, Milena, Nadia, Agustina, 774 y 744" */
export const recordar = () => {
    const nombres = [...PERSONAS, NUMEROS[774], NUMEROS[744]]
    return `${nombres.slice(0, -1).join(', ')} y ${nombres.at(-1)}`
}

export const dedicatoria = () => `♡ Para ${recordar()}. — ${NUMEROS.yo}`
