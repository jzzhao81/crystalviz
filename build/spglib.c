// Thin synchronous ABI for spglib 2.8.0. JS copies each array before release.
#include <stdlib.h>
#include "spglib.h"

static SpglibDataset *regular;
static SpglibMagneticDataset *magnetic;
static SpglibMagneticSpacegroupType group;
static const void *fields[12];

const void **analyze(double lattice[3][3], double positions[][3], int *types,
                     double *moments, int n, double tol, double mag_tol) {
    if (moments) {
        magnetic = spgms_get_magnetic_dataset(lattice, positions, types, moments,
                                             1, n, 1, tol, -1, mag_tol);
        if (!magnetic) return NULL;
        group = spg_get_magnetic_spacegroup_type(magnetic->uni_number);
        fields[0] = &magnetic->n_operations;
        fields[1] = magnetic->rotations;
        fields[2] = magnetic->translations;
        fields[3] = magnetic->equivalent_atoms;
        fields[4] = magnetic->primitive_lattice;
        fields[5] = &magnetic->uni_number;
        fields[6] = group.bns_number;
        fields[7] = &magnetic->msg_type;
        fields[8] = magnetic->time_reversals;
    } else {
        regular = spg_get_dataset(lattice, positions, types, n, tol);
        if (!regular) return NULL;
        fields[0] = &regular->n_operations;
        fields[1] = regular->rotations;
        fields[2] = regular->translations;
        fields[3] = regular->equivalent_atoms;
        fields[4] = regular->primitive_lattice;
        fields[5] = &regular->spacegroup_number;
        fields[6] = regular->international_symbol;
        fields[7] = regular->pointgroup_symbol;
        fields[8] = regular->wyckoffs;
        fields[9] = regular->site_symmetry_symbols;
    }
    return fields;
}

void release(void) {
    if (regular) spg_free_dataset(regular);
    if (magnetic) spg_free_magnetic_dataset(magnetic);
    regular = NULL;
    magnetic = NULL;
}
